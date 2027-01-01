// SPDX-License-Identifier: AGPL-3.0-only
// The stateless part of the system (solution design §2, §3.1, §5, §7): the API Lambda and HTTP API, the importer, the Cognito app
// client, the web and imports buckets and the CloudFront distribution. They share a stack because they reference each other:
// the app client registers CloudFront's URLs, CloudFront routes /api/* to the HTTP API, and the API's JWT
// authorizer accepts only that app client.

import { Aws, CfnOutput, Duration, Fn, RemovalPolicy, Stack, type StackProps, Token } from 'aws-cdk-lib';
import { AccessLogFormat } from 'aws-cdk-lib/aws-apigateway';
import { HttpApi, HttpMethod, HttpStage, LogGroupLogDestination } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import {
  AllowedMethods,
  CachePolicy,
  Distribution,
  Function as CloudFrontFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  GeoRestriction,
  HeadersFrameOption,
  HeadersReferrerPolicy,
  HttpVersion,
  OriginProtocolPolicy,
  OriginRequestPolicy,
  OriginSslPolicy,
  PriceClass,
  ResponseHeadersPolicy,
  ViewerProtocolPolicy,
  type BehaviorOptions,
} from 'aws-cdk-lib/aws-cloudfront';
import { HttpOrigin, S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import {
  CfnManagedLoginBranding,
  OAuthScope,
  UserPoolClient,
  type IUserPool,
  type UserPoolDomain,
} from 'aws-cdk-lib/aws-cognito';
import { PolicyDocument, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { IKey } from 'aws-cdk-lib/aws-kms';
import { Architecture, Code, Function as LambdaFunction, Runtime } from 'aws-cdk-lib/aws-lambda';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { BlockPublicAccess, Bucket, BucketEncryption, HttpMethods, ObjectOwnership } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import type { IDatabaseCluster, DatabaseSecret } from 'aws-cdk-lib/aws-rds';
import type { Construct } from 'constructs';
import type { Artifacts } from '../artifacts.ts';
import type { DeployConfig, Frontend } from '../config.ts';
import { suppress } from '../security.ts';
import { apiCsp, appCsp, permissionsPolicy } from '../web/headers.ts';
import { routerFunctionCode } from '../web/router.ts';
import { databaseName } from './data.ts';
import { Importer } from './importer.ts';

/** Must match OriginVerifyOptions.HeaderName in SpendTracker.Api. */
export const originVerifyHeader = 'x-origin-verify';

export interface AppStackProps extends StackProps {
  readonly config: DeployConfig;
  readonly artifacts: Artifacts;
  readonly dataKey: IKey;
  readonly logsKey: IKey;
  readonly cluster: IDatabaseCluster;
  readonly appSecret: DatabaseSecret;
  readonly userPool: IUserPool;
  readonly userPoolDomain: UserPoolDomain;
}

export class AppStack extends Stack {
  readonly apiFunction: LambdaFunction;
  readonly importerFunction: LambdaFunction;
  readonly httpApi: HttpApi;
  readonly distribution: Distribution;
  readonly appClient: UserPoolClient;

  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);
    const { config } = props;

    // ---- Origin verification secret (§7.3): CloudFront sends it, the API rejects requests without it (SEC-2).
    // CloudFront reads it through a CloudFormation dynamic reference, so it never appears in the template.
    const originSecret = new Secret(this, 'OriginVerify', {
      description: 'CloudFront origin-verify header value. Requests to the API without it get 403.',
      encryptionKey: props.dataKey,
      generateSecretString: { passwordLength: 48, excludePunctuation: true, includeSpace: false },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // ---- Imports bucket name (SEC-6). It's fixed here, not generated, because the CSP and the bucket's CORS rule each
    // need the other's address. The stack ID makes it unique without putting the account ID in a public header.
    const suffix = Fn.select(0, Fn.split('-', Fn.select(2, Fn.split('/', Aws.STACK_ID))));
    const importsBucketName = Fn.join('-', ['spend-tracker', config.environment, 'imports', suffix]);

    // ---- API Lambda: one role, scoped to exactly the resources it uses (§7.2, SEC-9).
    const apiLogs = new LogGroup(this, 'ApiFunctionLogs', {
      retention: RetentionDays.ONE_MONTH,
      encryptionKey: props.logsKey,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const apiRole = new Role(this, 'ApiFunctionRole', {
      assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
      description: 'Spend Tracker API: Data API on one cluster, two secrets, uploads to imports/, starting the importer, its own log group',
      inlinePolicies: {
        api: new PolicyDocument({
          statements: [
            new PolicyStatement({
              sid: 'Logs',
              actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
              resources: [apiLogs.logGroupArn, `${apiLogs.logGroupArn}:log-stream:*`],
            }),
            new PolicyStatement({
              sid: 'DataApi',
              actions: [
                'rds-data:ExecuteStatement',
                'rds-data:BatchExecuteStatement',
                'rds-data:BeginTransaction',
                'rds-data:CommitTransaction',
                'rds-data:RollbackTransaction',
              ],
              resources: [props.cluster.clusterArn],
            }),
            new PolicyStatement({
              sid: 'Secrets',
              actions: ['secretsmanager:GetSecretValue'],
              resources: [props.appSecret.secretArn, originSecret.secretArn],
            }),
            new PolicyStatement({
              sid: 'DecryptSecretsOnly',
              actions: ['kms:Decrypt'],
              resources: [props.dataKey.keyArn],
              conditions: { StringEquals: { 'kms:ViaService': `secretsmanager.${Aws.REGION}.amazonaws.com` } },
            }),
            new PolicyStatement({
              sid: 'EncryptUploadsOnly',
              actions: ['kms:GenerateDataKey'],
              resources: [props.dataKey.keyArn],
              conditions: { StringEquals: { 'kms:ViaService': `s3.${Aws.REGION}.amazonaws.com` } },
            }),
          ],
        }),
      },
    });

    this.apiFunction = new LambdaFunction(this, 'ApiFunction', {
      description: 'Spend Tracker API (ASP.NET Core Minimal API, Native AOT)',
      runtime: Runtime.PROVIDED_AL2023,
      architecture: Architecture.ARM_64,
      handler: 'bootstrap',
      code: Code.fromAsset(props.artifacts.apiDir),
      memorySize: 512,
      // Long enough for a paused database to wake (DataApiOptions.ResumeTimeout); API Gateway stops waiting at 30 s.
      timeout: Duration.seconds(29),
      role: apiRole,
      logGroup: apiLogs,
      environment: {
        // ARNs only, never secret values (§7.3).
        Database__Provider: 'DataApi',
        Database__ResourceArn: props.cluster.clusterArn,
        Database__SecretArn: props.appSecret.secretArn,
        Database__Name: databaseName,
        OriginVerify__SecretArn: originSecret.secretArn,
        Imports__Bucket: importsBucketName,
        Imports__KeyArn: props.dataKey.keyArn,
        BaseCurrency: config.baseCurrency,
      },
    });

    // ---- HTTP API: JWT authorizer for everything except /api/health, throttled, access-logged.
    const accessLogs = new LogGroup(this, 'ApiAccessLogs', {
      retention: RetentionDays.ONE_MONTH,
      encryptionKey: props.logsKey,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    this.httpApi = new HttpApi(this, 'HttpApi', {
      apiName: `spend-tracker-${config.environment}`,
      description: 'Spend Tracker API. Reached through CloudFront only (origin-verify header).',
      createDefaultStage: false,
    });
    new HttpStage(this, 'DefaultStage', {
      httpApi: this.httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { burstLimit: 20, rateLimit: 10 },
      accessLogSettings: {
        destination: new LogGroupLogDestination(accessLogs),
        // No query strings or headers: they can carry tokens or search text (SEC-13).
        format: AccessLogFormat.custom(
          JSON.stringify({
            requestId: '$context.requestId',
            time: '$context.requestTime',
            ip: '$context.identity.sourceIp',
            method: '$context.httpMethod',
            route: '$context.routeKey',
            status: '$context.status',
            latencyMs: '$context.responseLatency',
            authorizerError: '$context.authorizer.error',
          }),
        ),
      },
    });

    // ---- Web bucket: private, reached only by CloudFront through Origin Access Control.
    const webBucket = new Bucket(this, 'Web', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const webOrigin = S3BucketOrigin.withOriginAccessControl(webBucket);

    const router = new CloudFrontFunction(this, 'Router', {
      runtime: FunctionRuntime.JS_2_0,
      comment: 'Redirects / to the default app and serves index.html for app routes',
      code: FunctionCode.fromInline(routerFunctionCode(config.frontends, config.defaultFrontend)),
    });

    const cspOrigins = {
      cognitoIdp: `https://cognito-idp.${Aws.REGION}.amazonaws.com`,
      cognitoDomain: `https://${props.userPoolDomain.domainName}.auth.${Aws.REGION}.amazoncognito.com`,
      imports: `https://${importsBucketName}.s3.${Aws.REGION}.amazonaws.com`,
    };
    const headersPolicy = (id: string, csp: string) =>
      new ResponseHeadersPolicy(this, id, {
        comment: `Spend Tracker ${id}`,
        securityHeadersBehavior: {
          contentSecurityPolicy: { contentSecurityPolicy: csp, override: true },
          strictTransportSecurity: { accessControlMaxAge: Duration.days(730), includeSubdomains: true, override: true },
          contentTypeOptions: { override: true },
          frameOptions: { frameOption: HeadersFrameOption.DENY, override: true },
          referrerPolicy: { referrerPolicy: HeadersReferrerPolicy.NO_REFERRER, override: true },
        },
        customHeadersBehavior: {
          customHeaders: [
            { header: 'Permissions-Policy', value: permissionsPolicy, override: true },
            { header: 'Cross-Origin-Opener-Policy', value: 'same-origin', override: true },
          ],
        },
        removeHeaders: ['Server'],
      });

    const webBehavior = (policy: ResponseHeadersPolicy): BehaviorOptions => ({
      origin: webOrigin,
      viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
      cachePolicy: CachePolicy.CACHING_OPTIMIZED,
      responseHeadersPolicy: policy,
      compress: true,
      functionAssociations: [{ function: router, eventType: FunctionEventType.VIEWER_REQUEST }],
    });

    const apiHeaders = headersPolicy('ApiHeaders', apiCsp);
    const appHeaders = new Map<Frontend, ResponseHeadersPolicy>(
      config.frontends.map((f) => [f, headersPolicy(`${f === 'react' ? 'React' : 'Angular'}Headers`, appCsp(f, cspOrigins))]),
    );
    const defaultHeaders = appHeaders.get(config.defaultFrontend);
    if (defaultHeaders === undefined) throw new Error('defaultFrontend must be deployed');

    const additionalBehaviors: Record<string, BehaviorOptions> = {
      '/api/*': {
        origin: new HttpOrigin(`${this.httpApi.apiId}.execute-api.${Aws.REGION}.amazonaws.com`, {
          protocolPolicy: OriginProtocolPolicy.HTTPS_ONLY,
          originSslProtocols: [OriginSslPolicy.TLS_V1_2],
          customHeaders: { [originVerifyHeader]: originSecret.secretValue.unsafeUnwrap() },
        }),
        viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
        allowedMethods: AllowedMethods.ALLOW_ALL,
        cachePolicy: CachePolicy.CACHING_DISABLED,
        originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        responseHeadersPolicy: apiHeaders,
      },
    };
    for (const [frontend, policy] of appHeaders) additionalBehaviors[`/${frontend}/*`] = webBehavior(policy);

    const distribution = new Distribution(this, 'Distribution', {
      comment: `Spend Tracker ${config.environment}`,
      defaultBehavior: webBehavior(defaultHeaders),
      additionalBehaviors,
      geoRestriction: config.allowAllCountries ? undefined : GeoRestriction.allowlist(...config.allowedCountries),
      httpVersion: HttpVersion.HTTP2_AND_3,
      // PriceClass_All is the only class with edge locations in Australia and New Zealand.
      priceClass: PriceClass.PRICE_CLASS_ALL,
      // No minimumProtocolVersion: it has no effect with the default certificate (see AwsSolutions-CFR4 below).
      enableIpv6: true,
    });
    this.distribution = distribution;

    // ---- Imports bucket: the browser posts bank files to it with a form signed by the API (SEC-6).
    const importsBucket = new Bucket(this, 'Imports', {
      bucketName: importsBucketName,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.KMS,
      encryptionKey: props.dataKey,
      bucketKeyEnabled: true,
      enforceSSL: true,
      objectOwnership: ObjectOwnership.BUCKET_OWNER_ENFORCED,
      versioned: true,
      lifecycleRules: [
        {
          id: 'DeleteRawFiles',
          expiration: Duration.days(config.rawFileRetentionDays),
          noncurrentVersionExpiration: Duration.days(1),
          abortIncompleteMultipartUploadAfter: Duration.days(1),
        },
      ],
      cors: [
        {
          allowedMethods: [HttpMethods.POST],
          allowedOrigins: [`https://${distribution.distributionDomainName}`, ...config.devServerOrigins],
          allowedHeaders: [],
          maxAge: 3600,
        },
      ],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // The API signs upload forms and never touches a file itself. S3 checks each upload against this role.
    apiRole.addToPolicy(
      new PolicyStatement({ sid: 'SignUploads', actions: ['s3:PutObject'], resources: [importsBucket.arnForObjects('imports/*')] }),
    );

    this.importerFunction = new Importer(this, 'Importer', {
      codeDir: props.artifacts.importerDir,
      baseCurrency: config.baseCurrency,
      bucket: importsBucket,
      dataKey: props.dataKey,
      logsKey: props.logsKey,
      cluster: props.cluster,
      appSecret: props.appSecret,
    }).function;
    apiRole.addToPolicy(
      new PolicyStatement({ sid: 'StartImporter', actions: ['lambda:InvokeFunction'], resources: [this.importerFunction.functionArn] }),
    );
    this.apiFunction.addEnvironment('Imports__ImporterFunction', this.importerFunction.functionName);

    // ---- Cognito app client: public SPA client, code flow with PKCE only (SEC-8).
    const siteOrigin = (path: string) => `https://${distribution.distributionDomainName}${path}`;
    const callbackUrls: string[] = [];
    const logoutUrls: string[] = [];
    for (const frontend of config.frontends) {
      callbackUrls.push(siteOrigin(`/${frontend}/auth/callback`));
      logoutUrls.push(siteOrigin(`/${frontend}/signin`));
      for (const origin of config.devServerOrigins) {
        callbackUrls.push(`${origin}/${frontend}/auth/callback`);
        logoutUrls.push(`${origin}/${frontend}/signin`);
      }
    }
    this.appClient = new UserPoolClient(this, 'WebClient', {
      userPool: props.userPool,
      userPoolClientName: `spend-tracker-web-${config.environment}`,
      generateSecret: false,
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: Duration.minutes(15),
      idTokenValidity: Duration.minutes(15),
      refreshTokenValidity: Duration.hours(config.auth.refreshTokenHours),
      oAuth: {
        flows: { authorizationCodeGrant: true, implicitCodeGrant: false, clientCredentials: false },
        scopes: [OAuthScope.OPENID, OAuthScope.EMAIL, OAuthScope.PROFILE],
        callbackUrls,
        logoutUrls,
      },
    });

    new CfnManagedLoginBranding(this, 'ManagedLoginBranding', {
      userPoolId: props.userPool.userPoolId,
      clientId: this.appClient.userPoolClientId,
      useCognitoProvidedValues: true,
    });

    const userPoolIssuer = `https://cognito-idp.${Aws.REGION}.amazonaws.com/${props.userPool.userPoolId}`;
    const authorizer = new HttpJwtAuthorizer('Cognito', userPoolIssuer, { jwtAudience: [this.appClient.userPoolClientId] });
    const integration = new HttpLambdaIntegration('Api', this.apiFunction);
    const [healthRoute] = this.httpApi.addRoutes({ path: '/api/health', methods: [HttpMethod.GET], integration });
    this.httpApi.addRoutes({ path: '/api/{proxy+}', methods: [HttpMethod.ANY], integration, authorizer });

    // ---- Web assets plus each app's runtime config.json (§3.1): the bundles themselves contain no settings.
    const runtimeConfig = {
      auth: {
        authority: userPoolIssuer,
        clientId: this.appClient.userPoolClientId,
        logoutUrl: `${cspOrigins.cognitoDomain}/logout`,
      },
      sessionTimeoutMinutes: config.auth.sessionTimeoutMinutes,
    };
    for (const frontend of config.frontends) {
      new BucketDeployment(this, `Deploy-${frontend}`, {
        sources: [Source.asset(props.artifacts.webDir(frontend)), Source.jsonData('config.json', runtimeConfig)],
        destinationBucket: webBucket,
        destinationKeyPrefix: `${frontend}/`,
        prune: true,
        distribution,
        distributionPaths: [`/${frontend}/*`],
        memoryLimit: 512,
      });
    }

    // Both are read by ci/src/check-deployment.ts after each deploy.
    new CfnOutput(this, 'ApiUrl', { value: `https://${this.httpApi.apiId}.execute-api.${Aws.REGION}.amazonaws.com/` });
    new CfnOutput(this, 'SiteUrl', { value: `https://${distribution.distributionDomainName}/` });

    this.addSuppressions(webBucket, importsBucket, distribution, originSecret);
    if (healthRoute === undefined) throw new Error('health route missing');
    suppress(healthRoute, [
      {
        id: 'AwsSolutions-APIG4',
        reason: 'GET /api/health is the one deliberately anonymous route (ADR-0011): it returns a fixed status and nothing else, and the origin-verify header still applies.',
      },
    ]);
    suppress(apiRole, [
      {
        id: 'AwsSolutions-IAM5[Resource::<ApiFunctionLogs0D7A2434.Arn>:log-stream:*]',
        reason: 'Lambda creates its own log stream names at runtime; the wildcard is limited to streams inside this function\'s own log group.',
      },
      {
        id: 'AwsSolutions-IAM5[Resource::<ImportsC5EA4F6F.Arn>/imports/*]',
        reason: 'Each import has its own key under imports/. The API signs a form for one exact key, and that signature is what an upload is checked against.',
      },
    ]);
    this.suppressBucketDeploymentFindings();
  }

  /**
   * BucketDeployment is CDK's own construct for copying the web bundles. Its single Lambda lives at stack level,
   * outside the BucketDeployment constructs, so the acknowledgments go on that function.
   */
  private suppressBucketDeploymentFindings(): void {
    const provider = this.node.children.find((c) => c.node.id.startsWith('Custom::CDKBucketDeployment'));
    if (provider === undefined) throw new Error('BucketDeployment provider not found');
    // cdk-nag names the real account when synth knows it, as in every deploy, and the pseudo parameter otherwise.
    const account = Token.isUnresolved(this.account) ? '<AWS::AccountId>' : this.account;
    const fromCdk = 'CDK-provided BucketDeployment Lambda, which runs only during deploys:';
    suppress(provider, [
      {
        id: 'AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole]',
        reason: `${fromCdk} the managed policy only lets it write its own CloudWatch logs.`,
      },
      ...['s3:GetBucket*', 's3:GetObject*', 's3:List*', 's3:Abort*', 's3:DeleteObject*'].map((action) => ({
        id: `AwsSolutions-IAM5[Action::${action}]`,
        reason: `${fromCdk} ${action} is limited to the CDK assets bucket and this stack's web bucket.`,
      })),
      {
        id: `AwsSolutions-IAM5[Resource::arn:aws:s3:::cdk-hnb659fds-assets-${account}-${this.region}/*]`,
        reason: `${fromCdk} it reads the bundle zips that CDK uploaded to the bootstrap assets bucket.`,
      },
      {
        id: 'AwsSolutions-IAM5[Resource::<Web3C8945DB.Arn>/*]',
        reason: `${fromCdk} it replaces every object under the app prefix in this stack's web bucket.`,
      },
      {
        id: 'AwsSolutions-IAM5[Resource::*]',
        reason: `${fromCdk} CloudFront invalidations can't be scoped to a distribution ARN by this construct; only CreateInvalidation and GetInvalidation are granted.`,
      },
      {
        id: 'AwsSolutions-L1',
        reason: `${fromCdk} CDK pins its Python runtime and updates it with aws-cdk-lib; Dependabot keeps aws-cdk-lib current.`,
      },
    ]);
  }

  private addSuppressions(webBucket: Bucket, importsBucket: Bucket, distribution: Distribution, originSecret: Secret): void {
    suppress(webBucket, [
      {
        id: 'AwsSolutions-S1',
        reason: 'Holds only the public web bundles, replaced on every deploy. Requests are already visible in CloudFront metrics; access logs would add cost and nothing to investigate.',
      },
    ]);
    suppress(importsBucket, [
      {
        id: 'AwsSolutions-S1',
        reason: 'Every upload starts with an API call that is in the audit log, and only this app\'s roles can read files. Server access logs need another bucket to protect and expire.',
      },
    ]);
    suppress(distribution, [
      {
        id: 'AwsSolutions-CFR1',
        reason: 'Geo restriction is configured from allowedCountries; it is off only when the deployer sets allowAllCountries explicitly (SEC-15).',
      },
      {
        id: 'AwsSolutions-CFR2',
        reason: 'WAF is an optional extra (enableWaf, about US$8-10/month). Throttling, geo restriction and the origin-verify header cover the baseline (solution design §7.1).',
      },
      {
        id: 'AwsSolutions-CFR3',
        reason: 'Standard logs would record request paths and client IPs for a household app; API Gateway access logs already cover /api. Revisit with the WAF option.',
      },
      {
        id: 'AwsSolutions-CFR4',
        reason: 'Without a custom domain CloudFront uses its default certificate, whose viewer TLS policy can not be raised. TLS 1.2+ requires customDomain (see the deployment guide).',
      },
    ]);
    suppress(originSecret, [
      {
        id: 'AwsSolutions-SMG4',
        reason: 'Scheduled rotation would leave CloudFront sending the old value until the next deploy. The value is regenerated by replacing the secret on demand.',
      },
    ]);
  }
}
