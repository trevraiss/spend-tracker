// SPDX-License-Identifier: AGPL-3.0-only

/** The currencies the API accepts. Must match backend/src/SpendTracker.Data/Accounts/Currencies.cs; a test compares them. */
export const currencyCodes: readonly string[] = (
  'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD ' +
  'CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD ' +
  'HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD ' +
  'MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG ' +
  'QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS ' +
  'UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG'
).split(' ');

/** Every currency as "AUD – Australian Dollar", for a drop-down list. */
export function currencyOptions(locale = 'en-AU'): { readonly code: string; readonly label: string }[] {
  const names = new Intl.DisplayNames([locale], { type: 'currency', fallback: 'none' });
  return currencyCodes.map((code) => {
    const name = names.of(code);
    return { code, label: name ? `${code} – ${name}` : code };
  });
}
