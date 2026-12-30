// SPDX-License-Identifier: AGPL-3.0-only

using SpendTracker.Domain.Importing;

namespace SpendTracker.Domain.Tests;

/// <summary>
/// Damages good files in many ways and checks that the only failure is a clear refusal. The seed is fixed, so a
/// failure repeats. This is a quick check on every build, and doesn't replace coverage-guided fuzzing (SEC-7a).
/// </summary>
public sealed class DamagedFileTests
{
    private const int FilesPerSample = 3_000;

    private static readonly byte[][] Pieces =
        [.. new[] { "\"", "\"\"", "'", ",", ";", "\t", "|", "\r", "\n", "\r\n", "\0", "-", "(", ".", ",,,,,,,,,,,,,,,,,,,,", "99999999999999999999", "=1+1" }.Select(Samples.Utf8), [0xFF], [0xEF, 0xBB, 0xBF], [0xC3]];

    [Fact]
    public void OnlyFailsWithAClearRefusal()
    {
        var random = new Random(20260131);
        var read = 0;
        foreach (var sample in Samples.All.Select(Samples.Utf8))
        {
            var good = FormatDetector.Detect(sample).Format!;
            for (var i = 0; i < FilesPerSample; i++)
            {
                var file = Damage(sample, random);
                try
                {
                    Read(file, FormatDetector.Detect(file).Format ?? good);
                    read++;
                }
                catch (StatementFileException)
                {
                }

                try
                {
                    Read(file, good);
                }
                catch (StatementFileException)
                {
                }
            }
        }

        // Otherwise the damage is so bad that the test shows nothing.
        Assert.True(read > FilesPerSample, $"Only {read} files could be read.");
    }

    private static void Read(byte[] file, ImportFormat format)
    {
        using var stream = new MemoryStream(file);
        foreach (var line in StatementReader.Read(stream, format))
        {
            Assert.True(line.Line >= 1);
            if (line is StatementTransaction transaction)
            {
                Assert.NotEmpty(transaction.Description);
                Assert.DoesNotContain(transaction.Description, char.IsControl);
            }
        }
    }

    private static byte[] Damage(byte[] sample, Random random)
    {
        var file = sample.ToList();
        for (var changes = random.Next(1, 6); changes > 0; changes--)
        {
            var at = random.Next(file.Count);
            switch (random.Next(4))
            {
                case 0:
                    file[at] = (byte)random.Next(256);
                    break;
                case 1:
                    file.InsertRange(at, Pieces[random.Next(Pieces.Length)]);
                    break;
                case 2:
                    file.RemoveRange(at, Math.Min(random.Next(1, 20), file.Count - at - 1));
                    break;
                default:
                    file.InsertRange(at, file.GetRange(at, random.Next(file.Count - at)));
                    break;
            }
        }

        return [.. file];
    }
}
