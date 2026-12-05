using System.Windows;

namespace Crush80FirmwareInstaller;

/// <summary>
/// Interaction logic for App.xaml
/// </summary>
public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        if (UpdateApplier.TryParseApplyArgs(e.Args, out var applyRequest) && applyRequest is not null)
        {
            ShutdownMode = ShutdownMode.OnExplicitShutdown;
            var exitCode = UpdateApplier.RunApplyMode(applyRequest);
            Shutdown(exitCode);
            return;
        }

        UpdateApplier.TryParseCleanupArgs(e.Args, out var cleanupDirectory, out var updatedFromVersion);
        _ = UpdateApplier.CleanupUpdateDirectoryAsync(cleanupDirectory);

        var mainWindow = new MainWindow(updatedFromVersion);
        MainWindow = mainWindow;
        mainWindow.Show();
    }
}
