using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Xml;

[assembly: AssemblyTitle("F2A Photoshop 安装器")]
[assembly: AssemblyDescription("安装 F2A Photoshop 扩展")]
[assembly: AssemblyProduct("F2A")]

internal static class Setup
{
    private const string Title = "F2A Photoshop 安装器";
    private const string PluginId = "com.f2a.photoshop-to-ae";
    private const string ClassicId = "com.f2a.photoshop-classic";

    // Windows supplies the dialog styling. The result and its next step are the only content.
    [STAThread]
    private static int Main(string[] args)
    {
        bool updateOnly = args.Length == 1 && args[0] == "--update-only";
        bool quiet = updateOnly || (args.Length == 1 && args[0] == "--quiet");
        if (args.Length != 0 && !quiet)
            return 2;

        try
        {
            string commonFiles = Environment.GetFolderPath(Environment.SpecialFolder.CommonProgramFiles);
            using (var mutex = new Mutex(false, @"Global\F2A-Photoshop-Setup"))
            {
                if (!TakeInstallLock(mutex))
                    throw new InvalidOperationException("F2A 正在安装，请稍后重试。");
                try { Install(Path.Combine(commonFiles, "Adobe", "UXP"), updateOnly); }
                finally { mutex.ReleaseMutex(); }
            }
            if (!quiet)
                MessageBox.Show("安装完成。重新打开 Photoshop，在「增效工具」或「窗口 → 扩展」中打开 F2A。",
                    Title, MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }
        catch (Exception error)
        {
            if (!quiet)
                MessageBox.Show("安装失败。\n\n" + error.Message,
                    Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static bool TakeInstallLock(Mutex mutex)
    {
        try { return mutex.WaitOne(0); }
        catch (AbandonedMutexException) { return true; }
    }

    private static Version ReadVersion(string manifest)
    {
        var data = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(manifest));
        if (!PluginId.Equals(data["id"])) throw new InvalidDataException("Photoshop 扩展 ID 不匹配。");
        return new Version((string)data["version"]);
    }

    private static void Install(string uxpRoot, bool updateOnly)
    {
        string modern = Path.Combine(uxpRoot, "Extensions", PluginId);
        string classic = Path.Combine(Path.GetDirectoryName(uxpRoot), "CEP", "extensions", ClassicId);
        string modernManifest = Path.Combine(modern, "manifest.json");
        string classicManifest = Path.Combine(classic, "CSXS", "manifest.xml");
        Version installed = File.Exists(modernManifest) ? ReadVersion(modernManifest) : null;
        Version installedClassic = File.Exists(classicManifest) ? ReadClassicVersion(classicManifest) : null;
        if (updateOnly && installed == null && installedClassic == null) return;

        string staging = Path.Combine(uxpRoot, "F2A-setup-" + Guid.NewGuid().ToString("N"));
        string uxpPayload = Path.Combine(staging, "uxp"), cepPayload = Path.Combine(staging, "cep");
        var destinations = new List<string>();
        var payloads = new List<string>();
        bool committed = false;
        int replaced = 0;
        try {
            ExtractPlugin("photoshop/uxp/", uxpPayload);
            ExtractPlugin("photoshop/cep/", cepPayload);
            Version bundled = ReadVersion(Path.Combine(uxpPayload, "manifest.json"));
            if (!bundled.Equals(ReadClassicVersion(Path.Combine(cepPayload, "CSXS", "manifest.xml"))))
                throw new InvalidDataException("Photoshop 扩展版本不一致。");
            string shared = Directory.CreateDirectory(Path.Combine(cepPayload, "shared")).FullName;
            foreach (string name in new[] {"main.js", "selection.js", "blendNames.js"})
                File.Copy(Path.Combine(uxpPayload, name), Path.Combine(shared, name));

            // Existing opt-ins from before the CEP panel receive it on their first upgrade.
            // Subsequent updates respect removal of either host component.
            bool migrate = installed != null && installed < new Version(1, 0, 14);
            if (NeedsCopy(installed, bundled, updateOnly)) {
                destinations.Add(modern); payloads.Add(uxpPayload);
            }
            if (NeedsCopy(installedClassic, bundled, updateOnly && !(migrate && installedClassic == null))) {
                destinations.Add(classic); payloads.Add(cepPayload);
            }
            for (int i = 0; i < destinations.Count; i++) {
                string dest = destinations[i], previous = Path.Combine(staging, "previous-" + i);
                Directory.CreateDirectory(Path.GetDirectoryName(dest));
                if (Directory.Exists(dest)) Directory.Move(dest, previous);
                try { Directory.Move(payloads[i], dest); }
                catch { if (Directory.Exists(previous)) Directory.Move(previous, dest); throw; }
                replaced++;
            }
            committed = true;
        } catch {
            for (int i = replaced - 1; i >= 0; i--) {
                Directory.Move(destinations[i], payloads[i]);
                string previous = Path.Combine(staging, "previous-" + i);
                if (Directory.Exists(previous)) Directory.Move(previous, destinations[i]);
            }
            throw;
        } finally {
            if (Directory.Exists(staging) && (committed || Directory.GetDirectories(staging, "previous-*").Length == 0))
                Directory.Delete(staging, true);
        }
    }

    private static bool NeedsCopy(Version installed, Version bundled, bool updateOnly)
    {
        if (installed == null) return !updateOnly;
        return installed < bundled || (!updateOnly && installed == bundled);
    }

    private static Version ReadClassicVersion(string manifest)
    {
        var xml = new XmlDocument();
        xml.XmlResolver = null;
        xml.Load(manifest);
        if (xml.DocumentElement.GetAttribute("ExtensionBundleId") != ClassicId)
            throw new InvalidDataException("Photoshop CEP 扩展 ID 不匹配。");
        return new Version(xml.DocumentElement.GetAttribute("ExtensionBundleVersion"));
    }

    private static void ExtractPlugin(string prefix, string target)
    {
        Assembly assembly = Assembly.GetExecutingAssembly();
        foreach (string resource in assembly.GetManifestResourceNames())
        {
            if (!resource.StartsWith(prefix, StringComparison.Ordinal))
                continue;

            string relative = resource.Substring(prefix.Length).Replace('/', Path.DirectorySeparatorChar);
            string destination = Path.Combine(target, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(destination));
            using (Stream source = assembly.GetManifestResourceStream(resource))
            using (Stream output = File.Create(destination))
                source.CopyTo(output);
        }
    }
}
