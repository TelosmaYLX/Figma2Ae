using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("F2A Photoshop 安装器")]
[assembly: AssemblyDescription("安装 F2A Photoshop 扩展")]
[assembly: AssemblyProduct("F2A")]

internal static class Setup
{
    private const string Title = "F2A Photoshop 安装器";
    private const string PluginId = "com.f2a.photoshop-to-ae";
    private const string ResourcePrefix = "photoshop/uxp/";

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
                MessageBox.Show("安装完成。重新打开 Photoshop，在「增效工具」中打开带版本号的 F2A。",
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
        string extensions = Path.Combine(uxpRoot, "Extensions");
        string destination = Path.Combine(extensions, PluginId);
        string staging = Path.Combine(uxpRoot, "F2A-setup-" + Guid.NewGuid().ToString("N"));
        string payload = Path.Combine(staging, "new");
        string previous = Path.Combine(staging, "previous");
        bool installed = false;
        string manifest = Path.Combine(destination, "manifest.json");
        if (updateOnly && !File.Exists(manifest)) return;

        Directory.CreateDirectory(extensions);
        try
        {
            ExtractPlugin(payload);
            if (File.Exists(manifest)) {
                int comparison = ReadVersion(manifest).CompareTo(ReadVersion(Path.Combine(payload, "manifest.json")));
                if (comparison > 0 || (updateOnly && comparison == 0)) return;
            }
            if (Directory.Exists(destination))
                Directory.Move(destination, previous);

            try
            {
                Directory.Move(payload, destination);
                installed = true;
            }
            catch
            {
                if (Directory.Exists(previous))
                    Directory.Move(previous, destination);
                throw;
            }
        }
        finally
        {
            if (Directory.Exists(staging) && (installed || !Directory.Exists(previous)))
                Directory.Delete(staging, true);
        }
    }

    private static void ExtractPlugin(string target)
    {
        Assembly assembly = Assembly.GetExecutingAssembly();
        foreach (string resource in assembly.GetManifestResourceNames())
        {
            if (!resource.StartsWith(ResourcePrefix, StringComparison.Ordinal))
                continue;

            string relative = resource.Substring(ResourcePrefix.Length).Replace('/', Path.DirectorySeparatorChar);
            string destination = Path.Combine(target, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(destination));
            using (Stream source = assembly.GetManifestResourceStream(resource))
            using (Stream output = File.Create(destination))
                source.CopyTo(output);
        }

        if (!File.Exists(Path.Combine(target, "manifest.json")))
            throw new InvalidDataException("安装包缺少 Photoshop 扩展文件。");
    }
}
