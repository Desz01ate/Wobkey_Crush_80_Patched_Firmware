using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Win32;

namespace Crush80FirmwareInstaller;

public partial class MainWindow : Window
{
    private readonly string _applicationDirectory = AppContext.BaseDirectory;
    private LoadedCatalog? _loadedCatalog;
    private FirmwareRelease? _selectedRelease;
    private DeviceTarget? _selectedTarget;
    private FirmwareImage? _firmwareImage;
    private HidDeviceInfo? _deviceInfo;
    private CancellationTokenSource? _flashCancellation;
    private bool _busy;
    private int _selectionGeneration;

    // SignalRGB state
    private string _pluginsDirectory = SignalRgbManager.GetDefaultPluginsDirectory();
    private readonly ObservableCollection<SignalRgbPluginViewModel> _pluginViewModels = [];
    private readonly ObservableCollection<InstalledPluginFileInfo> _installedFiles = [];

    // VIA Backup state
    private readonly ViaBackupStore _viaBackupStore = new();
    private readonly ObservableCollection<ViaBackupRecord> _viaBackups = [];
    private HidDeviceInfo? _viaDeviceInfo;
    private CancellationTokenSource? _viaCancellation;

    public MainWindow()
    {
        InitializeComponent();
        PluginsItemsControl.ItemsSource = _pluginViewModels;
        InstalledFilesItemsControl.ItemsSource = _installedFiles;
        ViaBackupsItemsControl.ItemsSource = _viaBackups;
        ViaDbPathTextBlock.Text = $"Backups are stored in {_viaBackupStore.DatabasePath} so they persist across installer upgrades.";
        Loaded += async (_, _) =>
        {
            LoadViaBackups();
            await LoadCatalogAsync();
            await RefreshViaDeviceAsync();
        };
    }

    #region Navigation & General Actions

    private void NavTab_Checked(object sender, RoutedEventArgs e)
    {
        if (FirmwarePage == null || SignalRgbPage == null || ViaBackupPage == null)
        {
            return;
        }

        if (FirmwareNavTab.IsChecked == true)
        {
            FirmwarePage.Visibility = Visibility.Visible;
            SignalRgbPage.Visibility = Visibility.Collapsed;
            ViaBackupPage.Visibility = Visibility.Collapsed;
            FooterNoticeTextBlock.Text = "Recovery: if a firmware update fails, reconnect by USB and flash a valid firmware image again.";
        }
        else if (SignalRgbNavTab.IsChecked == true)
        {
            FirmwarePage.Visibility = Visibility.Collapsed;
            SignalRgbPage.Visibility = Visibility.Visible;
            ViaBackupPage.Visibility = Visibility.Collapsed;
            FooterNoticeTextBlock.Text = "SignalRGB: custom plugins require the patched firmware for hardware VIA hue control.";
            RefreshSignalRgbStatus();
        }
        else if (ViaBackupNavTab.IsChecked == true)
        {
            FirmwarePage.Visibility = Visibility.Collapsed;
            SignalRgbPage.Visibility = Visibility.Collapsed;
            ViaBackupPage.Visibility = Visibility.Visible;
            FooterNoticeTextBlock.Text = "VIA Backup: close SignalRGB and usevia.app before backing up or restoring to ensure exclusive HID access.";
            LoadViaBackups();
            _ = RefreshViaDeviceAsync();
        }
    }

    private void OpenFolderButton_Click(object sender, RoutedEventArgs e)
    {
        Process.Start(new ProcessStartInfo("explorer.exe", _applicationDirectory) { UseShellExecute = true });
    }

    private async void ReloadButton_Click(object sender, RoutedEventArgs e) => await LoadCatalogAsync();

    #endregion

    #region Catalog & Firmware Flasher Page

    private async Task LoadCatalogAsync()
    {
        if (_busy)
        {
            return;
        }

        try
        {
            _loadedCatalog = CatalogLoader.Load(_applicationDirectory);
            ProductNameTextBlock.Text = _loadedCatalog.Catalog.ProductName;
            SupportMessageTextBlock.Text = _loadedCatalog.Catalog.SupportMessage;
            Title = _loadedCatalog.Catalog.ProductName;

            var releases = _loadedCatalog.Catalog.Firmware
                .OrderByDescending(release => release.Recommended)
                .ThenByDescending(release => release.Version)
                .ToList();
            FirmwareComboBox.ItemsSource = releases;
            FirmwareComboBox.SelectedItem = releases.FirstOrDefault();
            AppendLog($"Loaded {releases.Count} firmware release(s) and {_loadedCatalog.Catalog.Plugins.Count} SignalRGB plugin(s) from {CatalogLoader.FileName}.");

            if (releases.Count == 0)
            {
                ClearFirmwareDetails("No firmware releases are configured.");
            }

            LoadSignalRgbPlugins();
        }
        catch (Exception exception)
        {
            _loadedCatalog = null;
            FirmwareComboBox.ItemsSource = null;
            ClearFirmwareDetails(exception.Message);
            SetDeviceMissing("Catalog unavailable", "Fix firmware-catalog.json, then reload it.");
            AppendLog($"Catalog error: {exception.Message}");
            AppendSignalRgbLog($"Catalog error: {exception.Message}");
            MessageBox.Show(this, exception.Message, "Unable to load firmware catalog", MessageBoxButton.OK, MessageBoxImage.Error);
        }

        await Task.CompletedTask;
    }

    private async void FirmwareComboBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loadedCatalog is null || FirmwareComboBox.SelectedItem is not FirmwareRelease release)
        {
            return;
        }

        var generation = ++_selectionGeneration;
        _selectedRelease = release;
        _selectedTarget = _loadedCatalog.TargetFor(release);
        _firmwareImage = null;
        _deviceInfo = null;
        FirmwareDescriptionTextBlock.Text = release.Description;
        FileTextBlock.Text = release.File;
        FormatTextBlock.Text = "Loading…";
        SizeTextBlock.Text = "Loading…";
        IntegrityTextBlock.Text = "Checking…";
        UpdateFlashAvailability();

        try
        {
            var path = _loadedCatalog.ResolveFirmwarePath(release);
            var image = await Task.Run(() => FirmwareImage.Load(path, release.Sha256));
            if (generation != _selectionGeneration)
            {
                return;
            }

            _firmwareImage = image;
            FormatTextBlock.Text = image.Format == FirmwareFormat.OtaImage ? "2 MB OTA image" : "Raw firmware";
            SizeTextBlock.Text = $"{image.FirmwareSize:N0} bytes, {image.ChunkCount:N0} chunks";
            IntegrityTextBlock.Text = image.CrcValid
                ? $"CRC valid, SHA-256 {image.Sha256[..12]}…"
                : $"CRC mismatch (computed 0x{image.ComputedCrc:X8})";
            IntegrityTextBlock.Foreground = image.CrcValid
                ? new SolidColorBrush(Color.FromRgb(21, 128, 61))
                : new SolidColorBrush(Color.FromRgb(185, 28, 28));
            FileTextBlock.Text = path;
            AppendLog($"Validated {release.DisplayName}: {image.FirmwareSize:N0} bytes, CRC {(image.CrcValid ? "OK" : "FAILED")}.");
        }
        catch (Exception exception)
        {
            if (generation != _selectionGeneration)
            {
                return;
            }

            ClearFirmwareDetails(exception.Message);
            AppendLog($"Firmware error: {exception.Message}");
        }

        await RefreshDeviceAsync();
    }

    private async Task RefreshDeviceAsync()
    {
        if (_selectedTarget is null || _busy)
        {
            return;
        }

        var target = _selectedTarget;
        SetDeviceSearching();
        try
        {
            var device = await Task.Run(() => HidDeviceEnumerator.Find(target));
            if (!ReferenceEquals(target, _selectedTarget))
            {
                return;
            }

            _deviceInfo = device;
            if (device is null)
            {
                SetDeviceMissing("Keyboard not found", $"Expected VID {target.VendorId}, PID {target.ProductId}, usage {target.UsagePage}.");
                AppendLog($"OTA interface not found for {target.Name}.");
            }
            else
            {
                DeviceStatusBorder.Background = new SolidColorBrush(Color.FromRgb(236, 253, 245));
                DeviceStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(167, 243, 208));
                DeviceStatusTextBlock.Text = "Keyboard ready";
                DeviceDetailsTextBlock.Text = $"{target.Name}\nHID reports: input {device.InputReportLength} bytes, output {device.OutputReportLength} bytes";
                AppendLog($"Found OTA interface: VID 0x{device.VendorId:X4}, PID 0x{device.ProductId:X4}, usage 0x{device.UsagePage:X4}.");
            }
        }
        catch (Exception exception)
        {
            _deviceInfo = null;
            SetDeviceMissing("Device scan failed", exception.Message);
            AppendLog($"Device scan error: {exception.Message}");
        }

        UpdateFlashAvailability();
    }

    private async void FlashButton_Click(object sender, RoutedEventArgs e)
    {
        if (_selectedRelease is null || _selectedTarget is null || _firmwareImage is null || _deviceInfo is null ||
            !_firmwareImage.CrcValid || !ConfirmationCheckBox.IsChecked.GetValueOrDefault())
        {
            return;
        }

        var confirmation = MessageBox.Show(
            this,
            $"Install {_selectedRelease.DisplayName} on {_selectedTarget.Name}?\n\nDo not disconnect the USB cable until the update finishes.",
            "Confirm firmware update",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning,
            MessageBoxResult.No);
        if (confirmation != MessageBoxResult.Yes)
        {
            return;
        }

        var shouldAutoBackup = AutoBackupViaCheckBox.IsChecked.GetValueOrDefault();
        if (shouldAutoBackup && SignalRgbManager.IsSignalRgbRunning(out _))
        {
            var sigWarning = MessageBox.Show(
                this,
                "SignalRGB is currently running. Simultaneous HID access can interfere with VIA backup and flashing.\n\nClose SignalRGB first for best reliability, or click Yes to continue anyway.",
                "SignalRGB is running",
                MessageBoxButton.YesNo,
                MessageBoxImage.Warning,
                MessageBoxResult.No);
            if (sigWarning != MessageBoxResult.Yes)
            {
                return;
            }
        }

        _flashCancellation = new CancellationTokenSource();
        SetBusy(true);
        FlashProgressBar.Value = 0;
        ProgressPercentTextBlock.Text = "0%";
        AppendLog($"Starting {_selectedRelease.DisplayName} update.");

        var progress = new Progress<FlashProgress>(value =>
        {
            FlashProgressBar.Value = value.Percent;
            ProgressPercentTextBlock.Text = $"{value.Percent}%";
            ProgressStatusTextBlock.Text = value.PacketsSent == 0
                ? value.Status
                : $"{value.Status}  {value.PacketsSent}/{value.TotalPackets} packets, {value.KilobytesPerSecond:F1} KB/s";
        });

        try
        {
            if (shouldAutoBackup)
            {
                var proceed = await TryAutoBackupBeforeFlashAsync(_selectedTarget, _selectedRelease, _flashCancellation.Token);
                if (!proceed)
                {
                    ProgressStatusTextBlock.Text = "Update aborted before flashing.";
                    AppendLog("Firmware update aborted by user after VIA auto-backup did not complete.");
                    return;
                }

                FlashProgressBar.Value = 0;
                ProgressPercentTextBlock.Text = "0%";
            }

            var result = await new OtaFlasher().FlashAsync(
                _deviceInfo,
                _selectedTarget,
                _firmwareImage,
                progress,
                _flashCancellation.Token);

            ProgressStatusTextBlock.Text = result.Message;
            AppendLog(result.Message);
            if (result.Success)
            {
                FlashProgressBar.Value = 100;
                ProgressPercentTextBlock.Text = "100%";
                MessageBox.Show(this, result.Message + "\n\nIf the keyboard does not respond, unplug and reconnect it.", "Update complete", MessageBoxButton.OK, MessageBoxImage.Information);
            }
            else
            {
                MessageBox.Show(this, result.Message, "Update failed", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }
        catch (OperationCanceledException)
        {
            ProgressStatusTextBlock.Text = "Update cancelled. Reconnect the keyboard before retrying.";
            AppendLog("Update cancelled by user.");
        }
        catch (Exception exception)
        {
            ProgressStatusTextBlock.Text = "Update failed.";
            AppendLog($"Update error: {exception.Message}");
            MessageBox.Show(this, exception.Message, "Update failed", MessageBoxButton.OK, MessageBoxImage.Error);
        }
        finally
        {
            _flashCancellation?.Dispose();
            _flashCancellation = null;
            SetBusy(false);
            _deviceInfo = null;
            await RefreshDeviceAsync();
            await RefreshViaDeviceAsync();
        }
    }

    private async void RefreshButton_Click(object sender, RoutedEventArgs e) => await RefreshDeviceAsync();

    private void ConfirmationCheckBox_Click(object sender, RoutedEventArgs e) => UpdateFlashAvailability();

    private void CancelButton_Click(object sender, RoutedEventArgs e) => _flashCancellation?.Cancel();

    private void Window_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (!_busy)
        {
            return;
        }

        var activeOperation = _flashCancellation is not null ? "firmware update" : "VIA backup/restore";
        var result = MessageBox.Show(this, $"A {activeOperation} is active. Cancel it and close the installer?", "Operation in progress", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No);
        if (result != MessageBoxResult.Yes)
        {
            e.Cancel = true;
            return;
        }

        _flashCancellation?.Cancel();
        _viaCancellation?.Cancel();
    }

    private void SetBusy(bool busy)
    {
        _busy = busy;
        FirmwareComboBox.IsEnabled = !busy;
        ReloadButton.IsEnabled = !busy;
        RefreshButton.IsEnabled = !busy;
        OpenFolderButton.IsEnabled = !busy;
        AutoBackupViaCheckBox.IsEnabled = !busy;
        ConfirmationCheckBox.IsEnabled = !busy;
        FirmwareNavTab.IsEnabled = !busy;
        SignalRgbNavTab.IsEnabled = !busy;
        ViaBackupNavTab.IsEnabled = !busy;
        CancelButton.Visibility = busy && _flashCancellation is not null ? Visibility.Visible : Visibility.Collapsed;
        ViaCancelButton.Visibility = busy && _viaCancellation is not null ? Visibility.Visible : Visibility.Collapsed;
        ViaImportButton.IsEnabled = !busy;
        ViaRefreshDeviceButton.IsEnabled = !busy;
        ViaBackupsItemsControl.IsEnabled = !busy;
        ViaBackupNameTextBox.IsEnabled = !busy;
        ViaBackupNotesTextBox.IsEnabled = !busy;
        UpdateFlashAvailability();
        UpdateViaAvailability();
    }

    private void UpdateFlashAvailability()
    {
        FlashButton.IsEnabled = !_busy &&
                                _selectedRelease is not null &&
                                _selectedTarget is not null &&
                                _firmwareImage is { CrcValid: true } &&
                                _deviceInfo is not null &&
                                ConfirmationCheckBox.IsChecked.GetValueOrDefault();
    }

    private void ClearFirmwareDetails(string message)
    {
        _firmwareImage = null;
        FormatTextBlock.Text = "Unavailable";
        SizeTextBlock.Text = "Unavailable";
        IntegrityTextBlock.Text = message;
        IntegrityTextBlock.Foreground = new SolidColorBrush(Color.FromRgb(185, 28, 28));
        UpdateFlashAvailability();
    }

    private void SetDeviceSearching()
    {
        _deviceInfo = null;
        DeviceStatusBorder.Background = new SolidColorBrush(Color.FromRgb(255, 247, 237));
        DeviceStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(254, 215, 170));
        DeviceStatusTextBlock.Text = "Searching for keyboard…";
        DeviceDetailsTextBlock.Text = "Checking Windows HID interfaces.";
        UpdateFlashAvailability();
    }

    private void SetDeviceMissing(string title, string details)
    {
        DeviceStatusBorder.Background = new SolidColorBrush(Color.FromRgb(254, 242, 242));
        DeviceStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(254, 202, 202));
        DeviceStatusTextBlock.Text = title;
        DeviceDetailsTextBlock.Text = details;
        UpdateFlashAvailability();
    }

    private void AppendLog(string message)
    {
        LogTextBox.AppendText($"[{DateTime.Now:HH:mm:ss}] {message}{Environment.NewLine}");
        LogTextBox.ScrollToEnd();
    }

    #endregion

    #region SignalRGB Plugin Management Page

    private void LoadSignalRgbPlugins()
    {
        _pluginViewModels.Clear();
        if (_loadedCatalog == null)
        {
            return;
        }

        foreach (var plugin in _loadedCatalog.Catalog.Plugins.OrderByDescending(p => p.Recommended).ThenBy(p => p.Name))
        {
            var sourcePath = _loadedCatalog.ResolvePluginPath(plugin);
            var destPath = Path.Combine(_pluginsDirectory, plugin.EffectiveDestinationFile);

            var vm = new SignalRgbPluginViewModel
            {
                Plugin = plugin,
                SourcePath = sourcePath,
                DestinationPath = destPath
            };

            _pluginViewModels.Add(vm);
        }

        RefreshSignalRgbStatus();
    }

    private void RefreshSignalRgbStatus()
    {
        PluginsFolderTextBox.Text = _pluginsDirectory;

        // Folder status
        var folderExists = Directory.Exists(_pluginsDirectory);
        if (folderExists)
        {
            PluginsFolderStatusBorder.Background = new SolidColorBrush(Color.FromRgb(240, 253, 244));
            PluginsFolderStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(187, 247, 208));
            PluginsFolderStatusTextBlock.Text = "Directory Ready";
            PluginsFolderStatusTextBlock.Foreground = new SolidColorBrush(Color.FromRgb(21, 128, 61));
        }
        else
        {
            PluginsFolderStatusBorder.Background = new SolidColorBrush(Color.FromRgb(255, 251, 235));
            PluginsFolderStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(254, 240, 138));
            PluginsFolderStatusTextBlock.Text = "Will create on install";
            PluginsFolderStatusTextBlock.Foreground = new SolidColorBrush(Color.FromRgb(180, 83, 9));
        }

        // Process status
        var isRunning = SignalRgbManager.IsSignalRgbRunning(out var procCount);
        if (isRunning)
        {
            SignalRgbProcessStatusBorder.Background = new SolidColorBrush(Color.FromRgb(240, 253, 244));
            SignalRgbProcessStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(187, 247, 208));
            SignalRgbProcessStatusTextBlock.Text = $"Running ({procCount} process{(procCount > 1 ? "es" : "")})";
            SignalRgbProcessStatusTextBlock.Foreground = new SolidColorBrush(Color.FromRgb(21, 128, 61));
        }
        else
        {
            SignalRgbProcessStatusBorder.Background = new SolidColorBrush(Color.FromRgb(248, 250, 252));
            SignalRgbProcessStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(226, 232, 240));
            SignalRgbProcessStatusTextBlock.Text = "Not running";
            SignalRgbProcessStatusTextBlock.Foreground = new SolidColorBrush(Color.FromRgb(100, 116, 139));
        }

        // Refresh each plugin's installation state
        foreach (var vm in _pluginViewModels)
        {
            var (state, statusText, date, size, sha256) = SignalRgbManager.InspectPlugin(vm.Plugin, vm.SourcePath, _pluginsDirectory);
            vm.State = state;
            vm.StatusText = statusText;
            vm.InstalledDate = date;
            vm.InstalledFileSize = size;
            vm.InstalledSha256 = sha256;
        }

        // Scan installed files in directory
        _installedFiles.Clear();
        var scannedFiles = SignalRgbManager.ScanInstalledPlugins(_pluginsDirectory, _loadedCatalog?.Catalog.Plugins);
        foreach (var file in scannedFiles)
        {
            _installedFiles.Add(file);
        }

        InstalledCountTextBlock.Text = $"{_installedFiles.Count} plugin file{(_installedFiles.Count == 1 ? "" : "s")}";
    }

    private void PluginInstallButton_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: SignalRgbPluginViewModel vm })
        {
            return;
        }

        vm.IsBusy = true;
        try
        {
            var success = SignalRgbManager.InstallPlugin(vm.SourcePath, vm.DestinationPath, out var message);
            AppendSignalRgbLog(message);
            if (!success)
            {
                MessageBox.Show(this, message, "Plugin Installation Error", MessageBoxButton.OK, MessageBoxImage.Error);
            }
            else
            {
                if (SignalRgbManager.IsSignalRgbRunning(out _))
                {
                    AppendSignalRgbLog("Note: SignalRGB is running. Click 'Restart SignalRGB' to apply new plugin changes.");
                }
            }
        }
        finally
        {
            vm.IsBusy = false;
            RefreshSignalRgbStatus();
        }
    }

    private void PluginUninstallButton_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: SignalRgbPluginViewModel vm })
        {
            return;
        }

        var confirm = MessageBox.Show(
            this,
            $"Remove plugin {vm.Plugin.EffectiveDestinationFile} from SignalRGB?",
            "Confirm Uninstall",
            MessageBoxButton.YesNo,
            MessageBoxImage.Question);

        if (confirm != MessageBoxResult.Yes)
        {
            return;
        }

        vm.IsBusy = true;
        try
        {
            var success = SignalRgbManager.UninstallPlugin(vm.DestinationPath, out var message);
            AppendSignalRgbLog(message);
            if (!success)
            {
                MessageBox.Show(this, message, "Plugin Removal Error", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }
        finally
        {
            vm.IsBusy = false;
            RefreshSignalRgbStatus();
        }
    }

    private void InstallRecommendedButton_Click(object sender, RoutedEventArgs e)
    {
        var recommended = _pluginViewModels.Where(p => p.Plugin.Recommended).ToList();
        if (recommended.Count == 0)
        {
            MessageBox.Show(this, "No recommended plugins found in catalog.", "Install Recommended", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }

        var installedCount = 0;
        foreach (var vm in recommended)
        {
            vm.IsBusy = true;
            try
            {
                if (SignalRgbManager.InstallPlugin(vm.SourcePath, vm.DestinationPath, out var message))
                {
                    installedCount++;
                    AppendSignalRgbLog(message);
                }
                else
                {
                    AppendSignalRgbLog($"Error: {message}");
                }
            }
            finally
            {
                vm.IsBusy = false;
            }
        }

        RefreshSignalRgbStatus();
        var notice = $"Installed {installedCount} recommended plugin(s).";
        if (SignalRgbManager.IsSignalRgbRunning(out _))
        {
            notice += "\n\nSignalRGB is running. Click 'Restart SignalRGB' or restart SignalRGB manually to load the plugins.";
        }

        MessageBox.Show(this, notice, "Recommended Plugins Installed", MessageBoxButton.OK, MessageBoxImage.Information);
    }

    private void UninstallAllButton_Click(object sender, RoutedEventArgs e)
    {
        var installed = _pluginViewModels.Where(p => p.IsInstalled).ToList();
        if (installed.Count == 0)
        {
            MessageBox.Show(this, "No managed Crush 80 plugins are currently installed.", "Uninstall Plugins", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }

        var confirm = MessageBox.Show(
            this,
            $"Remove all {installed.Count} Wobkey Crush 80 plugins from the SignalRGB directory?",
            "Confirm Uninstall All",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning);

        if (confirm != MessageBoxResult.Yes)
        {
            return;
        }

        foreach (var vm in installed)
        {
            vm.IsBusy = true;
            try
            {
                if (SignalRgbManager.UninstallPlugin(vm.DestinationPath, out var message))
                {
                    AppendSignalRgbLog(message);
                }
            }
            finally
            {
                vm.IsBusy = false;
            }
        }

        RefreshSignalRgbStatus();
        MessageBox.Show(this, "All managed Wobkey Crush 80 plugins have been removed.", "Uninstall Complete", MessageBoxButton.OK, MessageBoxImage.Information);
    }

    private void DeleteInstalledFileButton_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: InstalledPluginFileInfo fileInfo })
        {
            return;
        }

        var confirm = MessageBox.Show(
            this,
            $"Delete plugin file '{fileInfo.FileName}' from SignalRGB directory?",
            "Confirm Delete File",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning);

        if (confirm != MessageBoxResult.Yes)
        {
            return;
        }

        if (SignalRgbManager.UninstallPlugin(fileInfo.FullPath, out var message))
        {
            AppendSignalRgbLog(message);
        }
        else
        {
            MessageBox.Show(this, message, "Delete Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }

        RefreshSignalRgbStatus();
    }

    private void BrowsePluginFolderButton_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFolderDialog
        {
            Title = "Select SignalRGB Plugins Directory",
            InitialDirectory = Directory.Exists(_pluginsDirectory) ? _pluginsDirectory : Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)
        };

        if (dialog.ShowDialog(this) == true)
        {
            _pluginsDirectory = dialog.FolderName;
            AppendSignalRgbLog($"Selected custom plugins directory: {_pluginsDirectory}");
            LoadSignalRgbPlugins();
        }
    }

    private void ResetPluginFolderButton_Click(object sender, RoutedEventArgs e)
    {
        _pluginsDirectory = SignalRgbManager.GetDefaultPluginsDirectory();
        AppendSignalRgbLog($"Reset plugins directory to default: {_pluginsDirectory}");
        LoadSignalRgbPlugins();
    }

    private void OpenPluginsFolderButton_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            if (!Directory.Exists(_pluginsDirectory))
            {
                Directory.CreateDirectory(_pluginsDirectory);
            }

            Process.Start(new ProcessStartInfo("explorer.exe", _pluginsDirectory) { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, $"Unable to open folder: {ex.Message}", "Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void RestartSignalRgbButton_Click(object sender, RoutedEventArgs e)
    {
        var confirm = MessageBox.Show(
            this,
            "This will close active SignalRGB processes and relaunch SignalRGB.\n\nContinue?",
            "Restart SignalRGB",
            MessageBoxButton.YesNo,
            MessageBoxImage.Question);

        if (confirm != MessageBoxResult.Yes)
        {
            return;
        }

        if (SignalRgbManager.RestartSignalRgb(out var message))
        {
            AppendSignalRgbLog(message);
            MessageBox.Show(this, message, "Restart SignalRGB", MessageBoxButton.OK, MessageBoxImage.Information);
        }
        else
        {
            AppendSignalRgbLog($"Restart failed: {message}");
            MessageBox.Show(this, message, "Restart SignalRGB Failed", MessageBoxButton.OK, MessageBoxImage.Warning);
        }

        RefreshSignalRgbStatus();
    }

    private void RefreshSignalRgbButton_Click(object sender, RoutedEventArgs e)
    {
        RefreshSignalRgbStatus();
        AppendSignalRgbLog("Refreshed SignalRGB plugin and process status.");
    }

    private void AppendSignalRgbLog(string message)
    {
        SignalRgbLogTextBox.AppendText($"[{DateTime.Now:HH:mm:ss}] {message}{Environment.NewLine}");
        SignalRgbLogTextBox.ScrollToEnd();
    }

    #endregion

    #region VIA Keymap Backup & Restore Page

    private void UpdateViaAvailability()
    {
        ViaBackupButton.IsEnabled = !_busy && _viaDeviceInfo is not null;
    }

    private void LoadViaBackups()
    {
        try
        {
            var records = _viaBackupStore.ListBackups();
            _viaBackups.Clear();
            foreach (var record in records)
            {
                _viaBackups.Add(record);
            }

            ViaBackupCountTextBlock.Text = $"{_viaBackups.Count} backup{(_viaBackups.Count == 1 ? "" : "s")} stored in local database";
            ViaEmptyStateBorder.Visibility = _viaBackups.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        }
        catch (Exception ex)
        {
            AppendViaLog($"Database error: {ex.Message}");
            MessageBox.Show(this, $"Unable to load VIA backups database:\n{ex.Message}", "Database Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private async Task RefreshViaDeviceAsync()
    {
        if (_busy)
        {
            return;
        }

        var signalRgbRunning = SignalRgbManager.IsSignalRgbRunning(out _);
        ViaSignalRgbWarningBorder.Visibility = signalRgbRunning ? Visibility.Visible : Visibility.Collapsed;

        ViaDeviceStatusBorder.Background = new SolidColorBrush(Color.FromRgb(255, 247, 237));
        ViaDeviceStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(254, 215, 170));
        ViaDeviceStatusTextBlock.Text = "Searching for VIA interface…";
        ViaDeviceDetailsTextBlock.Text = "Checking Windows HID interfaces.";
        _viaDeviceInfo = null;
        UpdateViaAvailability();

        try
        {
            var vid = _selectedTarget?.ParsedVendorId ?? ViaProtocolConstants.DefaultVendorId;
            var pid = _selectedTarget?.ParsedProductId ?? ViaProtocolConstants.DefaultProductId;
            var device = await Task.Run(() => ViaBackupService.FindViaDevice(vid, pid));
            _viaDeviceInfo = device;

            if (device is null)
            {
                ViaDeviceStatusBorder.Background = new SolidColorBrush(Color.FromRgb(254, 242, 242));
                ViaDeviceStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(254, 202, 202));
                ViaDeviceStatusTextBlock.Text = "VIA interface not found";
                ViaDeviceDetailsTextBlock.Text = $"Expected VID 0x{vid:X4}, PID 0x{pid:X4}, Usage Page 0x{ViaProtocolConstants.ViaUsagePage:X4}. Connect via wired USB.";
            }
            else
            {
                ViaDeviceStatusBorder.Background = new SolidColorBrush(Color.FromRgb(236, 253, 245));
                ViaDeviceStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(167, 243, 208));
                ViaDeviceStatusTextBlock.Text = "VIA interface ready";
                ViaDeviceDetailsTextBlock.Text = $"VID 0x{device.VendorId:X4}, PID 0x{device.ProductId:X4}, Usage Page 0x{device.UsagePage:X4} (Usage 0x{device.Usage:X2})\nHID reports: input {device.InputReportLength} bytes, output {device.OutputReportLength} bytes";
            }
        }
        catch (Exception ex)
        {
            _viaDeviceInfo = null;
            ViaDeviceStatusBorder.Background = new SolidColorBrush(Color.FromRgb(254, 242, 242));
            ViaDeviceStatusBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(254, 202, 202));
            ViaDeviceStatusTextBlock.Text = "VIA device scan failed";
            ViaDeviceDetailsTextBlock.Text = ex.Message;
            AppendViaLog($"VIA device scan error: {ex.Message}");
        }

        UpdateViaAvailability();
    }

    private async Task<bool> TryAutoBackupBeforeFlashAsync(DeviceTarget target, FirmwareRelease release, CancellationToken cancellationToken)
    {
        ProgressStatusTextBlock.Text = "Backing up VIA keymap before flashing…";
        AppendLog("Auto-backup enabled: reading VIA keymap & RGB settings before flashing…");

        try
        {
            var viaDevice = await Task.Run(
                () => ViaBackupService.FindViaDevice(target.ParsedVendorId, target.ParsedProductId),
                cancellationToken);

            if (viaDevice is null)
            {
                AppendLog("Auto-backup warning: VIA interface (0xFF60) was not found.");
                var choice = MessageBox.Show(
                    this,
                    "The VIA interface (Usage Page 0xFF60) was not found, so an automatic pre-flash backup could not be created.\n\nContinue flashing firmware WITHOUT a VIA backup?",
                    "VIA Auto-Backup Unavailable",
                    MessageBoxButton.YesNo,
                    MessageBoxImage.Warning,
                    MessageBoxResult.No);
                return choice == MessageBoxResult.Yes;
            }

            var viaProgress = new Progress<ViaOperationProgress>(p =>
            {
                FlashProgressBar.Value = p.Percent;
                ProgressPercentTextBlock.Text = $"{p.Percent}%";
                ProgressStatusTextBlock.Text = $"Auto-backup: {p.Status}";
            });

            await using var transport = await HidViaTransport.OpenAsync(viaDevice, cancellationToken);
            var service = new ViaBackupService(transport);
            var config = await service.BackupAsync(viaProgress, cancellationToken);

            var backupName = $"Pre-flash ({release.DisplayName})";
            var record = _viaBackupStore.SaveBackup(
                name: backupName,
                config: config,
                source: ViaBackupSource.PreFlash,
                notes: $"Automatic backup captured before flashing {release.DisplayName}.",
                deviceName: target.Name,
                firmwareContext: release.DisplayName);

            LoadViaBackups();
            AppendLog($"Auto-backup saved (#{record.Id}: {record.Name}, {record.Layers} layers, SHA {record.ShortSha256}).");
            AppendViaLog($"Saved pre-flash backup #{record.Id} '{record.Name}' ({record.Layers} layers, {record.KeyCount} keys).");
            return true;
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            AppendLog($"Auto-backup failed: {ex.Message}");
            var choice = MessageBox.Show(
                this,
                $"Automatic VIA backup failed:\n{ex.Message}\n\nContinue flashing firmware WITHOUT a VIA backup?",
                "VIA Auto-Backup Failed",
                MessageBoxButton.YesNo,
                MessageBoxImage.Warning,
                MessageBoxResult.No);
            return choice == MessageBoxResult.Yes;
        }
    }

    private async void ViaBackupButton_Click(object sender, RoutedEventArgs e)
    {
        if (_busy || _viaDeviceInfo is null)
        {
            return;
        }

        if (!ConfirmExclusiveHidAccess("backing up"))
        {
            return;
        }

        var name = ViaBackupNameTextBox.Text.Trim();
        var notes = ViaBackupNotesTextBox.Text.Trim();
        var deviceInfo = _viaDeviceInfo;

        _viaCancellation = new CancellationTokenSource();
        SetBusy(true);
        ViaProgressBar.Value = 0;
        ViaProgressPercentTextBlock.Text = "0%";
        ViaProgressStatusTextBlock.Text = "Opening VIA HID interface…";
        AppendViaLog("Starting VIA keymap & RGB backup…");

        var progress = new Progress<ViaOperationProgress>(p =>
        {
            ViaProgressBar.Value = p.Percent;
            ViaProgressPercentTextBlock.Text = $"{p.Percent}%";
            ViaProgressStatusTextBlock.Text = p.Status;
        });

        try
        {
            await using var transport = await HidViaTransport.OpenAsync(deviceInfo, _viaCancellation.Token);
            var service = new ViaBackupService(transport);
            var config = await service.BackupAsync(progress, _viaCancellation.Token);

            var record = _viaBackupStore.SaveBackup(
                name: name,
                config: config,
                source: ViaBackupSource.Manual,
                notes: notes,
                deviceName: _selectedTarget?.Name ?? "Wobkey Crush 80 (Wired USB)");

            ViaBackupNameTextBox.Text = string.Empty;
            ViaBackupNotesTextBox.Text = string.Empty;
            LoadViaBackups();

            AppendViaLog($"Saved backup #{record.Id} '{record.Name}' ({record.Layers} layers, {record.KeyCount} keys, RGB: {record.RgbSummary}, SHA {record.ShortSha256}).");
            MessageBox.Show(
                this,
                $"VIA backup '{record.Name}' saved to local database.\n\nLayers: {record.Layers} ({record.KeyCount} keys)\nRGB: {record.RgbSummary}",
                "Backup Complete",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (OperationCanceledException)
        {
            ViaProgressStatusTextBlock.Text = "Backup cancelled.";
            AppendViaLog("VIA backup cancelled by user.");
        }
        catch (Exception ex)
        {
            ViaProgressStatusTextBlock.Text = "Backup failed.";
            AppendViaLog($"VIA backup error: {ex.Message}");
            MessageBox.Show(this, $"VIA backup failed:\n{ex.Message}", "Backup Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }
        finally
        {
            _viaCancellation?.Dispose();
            _viaCancellation = null;
            SetBusy(false);
            await RefreshViaDeviceAsync();
        }
    }

    private async void ViaRestoreBackupButton_Click(object sender, RoutedEventArgs e)
    {
        if (_busy || sender is not Button { Tag: ViaBackupRecord record })
        {
            return;
        }

        if (_viaDeviceInfo is null)
        {
            await RefreshViaDeviceAsync();
            if (_viaDeviceInfo is null)
            {
                MessageBox.Show(
                    this,
                    "VIA interface not found. Connect the keyboard via wired USB and click 'Refresh VIA device'.",
                    "Keyboard Not Found",
                    MessageBoxButton.OK,
                    MessageBoxImage.Warning);
                return;
            }
        }

        if (!ConfirmExclusiveHidAccess("restoring"))
        {
            return;
        }

        var confirm = MessageBox.Show(
            this,
            $"Restore backup '{record.Name}' ({record.CreatedAtLocalFormatted}) to the connected keyboard?\n\n" +
            $"This will overwrite any keymap differences ({record.Layers} layers, {record.KeyCount} keys) and RGB settings, then verify all bytes.",
            "Confirm VIA Restore",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning,
            MessageBoxResult.No);

        if (confirm != MessageBoxResult.Yes)
        {
            return;
        }

        ViaConfigData config;
        try
        {
            config = record.ParseConfig();
        }
        catch (Exception ex)
        {
            AppendViaLog($"Failed to parse backup #{record.Id}: {ex.Message}");
            MessageBox.Show(this, $"Stored backup is invalid:\n{ex.Message}", "Invalid Backup", MessageBoxButton.OK, MessageBoxImage.Error);
            return;
        }

        var deviceInfo = _viaDeviceInfo;
        _viaCancellation = new CancellationTokenSource();
        SetBusy(true);
        ViaProgressBar.Value = 0;
        ViaProgressPercentTextBlock.Text = "0%";
        ViaProgressStatusTextBlock.Text = "Opening VIA HID interface…";
        AppendViaLog($"Starting restore of backup #{record.Id} '{record.Name}'…");

        var progress = new Progress<ViaOperationProgress>(p =>
        {
            ViaProgressBar.Value = p.Percent;
            ViaProgressPercentTextBlock.Text = $"{p.Percent}%";
            ViaProgressStatusTextBlock.Text = p.Status;
        });

        try
        {
            await using var transport = await HidViaTransport.OpenAsync(deviceInfo, _viaCancellation.Token);
            var service = new ViaBackupService(transport);
            var result = await service.RestoreAsync(config, progress, _viaCancellation.Token);

            ViaProgressStatusTextBlock.Text = result.Message;
            AppendViaLog(result.Message);

            if (result.Success)
            {
                ViaProgressBar.Value = 100;
                ViaProgressPercentTextBlock.Text = "100%";
                MessageBox.Show(this, result.Message, "Restore Complete", MessageBoxButton.OK, MessageBoxImage.Information);
            }
            else
            {
                MessageBox.Show(this, result.Message, "Restore Failed", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }
        catch (OperationCanceledException)
        {
            ViaProgressStatusTextBlock.Text = "Restore cancelled.";
            AppendViaLog("VIA restore cancelled by user.");
        }
        catch (Exception ex)
        {
            ViaProgressStatusTextBlock.Text = "Restore failed.";
            AppendViaLog($"VIA restore error: {ex.Message}");
            MessageBox.Show(this, $"VIA restore failed:\n{ex.Message}", "Restore Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }
        finally
        {
            _viaCancellation?.Dispose();
            _viaCancellation = null;
            SetBusy(false);
            await RefreshViaDeviceAsync();
        }
    }

    private void ViaExportBackupButton_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: ViaBackupRecord record })
        {
            return;
        }

        var safeName = string.Concat(record.Name.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
        if (string.IsNullOrWhiteSpace(safeName))
        {
            safeName = $"via_backup_{record.Id}";
        }

        var dialog = new SaveFileDialog
        {
            Title = "Export VIA Backup as JSON",
            Filter = "VIA Backup JSON (*.json)|*.json|All Files (*.*)|*.*",
            FileName = $"{safeName}.json",
            DefaultExt = ".json"
        };

        if (dialog.ShowDialog(this) != true)
        {
            return;
        }

        try
        {
            _viaBackupStore.ExportToJsonFile(record.Id, dialog.FileName);
            AppendViaLog($"Exported backup #{record.Id} '{record.Name}' to {dialog.FileName}.");
            MessageBox.Show(this, $"Exported to:\n{dialog.FileName}", "Export Complete", MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            AppendViaLog($"Export failed: {ex.Message}");
            MessageBox.Show(this, $"Unable to export backup:\n{ex.Message}", "Export Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void ViaImportButton_Click(object sender, RoutedEventArgs e)
    {
        if (_busy)
        {
            return;
        }

        var dialog = new OpenFileDialog
        {
            Title = "Import VIA Backup JSON (via_backup.py compatible)",
            Filter = "VIA Backup JSON (*.json)|*.json|All Files (*.*)|*.*"
        };

        if (dialog.ShowDialog(this) != true)
        {
            return;
        }

        try
        {
            var record = _viaBackupStore.ImportFromJsonFile(dialog.FileName);
            LoadViaBackups();
            AppendViaLog($"Imported '{record.Name}' (#{record.Id}, {record.Layers} layers, {record.KeyCount} keys) from {dialog.FileName}.");
            MessageBox.Show(
                this,
                $"Imported backup '{record.Name}' into the local SQLite database.\n\nLayers: {record.Layers} ({record.KeyCount} keys)\nRGB: {record.RgbSummary}",
                "Import Complete",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            AppendViaLog($"Import failed: {ex.Message}");
            MessageBox.Show(this, $"Unable to import VIA backup:\n{ex.Message}", "Import Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void ViaRenameBackupButton_Click(object sender, RoutedEventArgs e)
    {
        if (_busy || sender is not Button { Tag: ViaBackupRecord record })
        {
            return;
        }

        if (!ShowRenameBackupDialog(record.Name, record.Notes, out var newName, out var newNotes))
        {
            return;
        }

        try
        {
            _viaBackupStore.RenameBackup(record.Id, newName, newNotes);
            LoadViaBackups();
            AppendViaLog($"Renamed backup #{record.Id} to '{newName}'.");
        }
        catch (Exception ex)
        {
            AppendViaLog($"Rename failed: {ex.Message}");
            MessageBox.Show(this, $"Unable to rename backup:\n{ex.Message}", "Rename Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void ViaDeleteBackupButton_Click(object sender, RoutedEventArgs e)
    {
        if (_busy || sender is not Button { Tag: ViaBackupRecord record })
        {
            return;
        }

        var confirm = MessageBox.Show(
            this,
            $"Permanently delete backup '{record.Name}' ({record.CreatedAtLocalFormatted}) from the local database?",
            "Confirm Delete Backup",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning,
            MessageBoxResult.No);

        if (confirm != MessageBoxResult.Yes)
        {
            return;
        }

        try
        {
            _viaBackupStore.DeleteBackup(record.Id);
            LoadViaBackups();
            AppendViaLog($"Deleted backup #{record.Id} '{record.Name}'.");
        }
        catch (Exception ex)
        {
            AppendViaLog($"Delete failed: {ex.Message}");
            MessageBox.Show(this, $"Unable to delete backup:\n{ex.Message}", "Delete Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private async void ViaRefreshDeviceButton_Click(object sender, RoutedEventArgs e)
    {
        await RefreshViaDeviceAsync();
        AppendViaLog(_viaDeviceInfo is not null
            ? $"VIA interface ready (VID 0x{_viaDeviceInfo.VendorId:X4}, PID 0x{_viaDeviceInfo.ProductId:X4}, UsagePage 0x{_viaDeviceInfo.UsagePage:X4})."
            : "VIA interface not found.");
    }

    private void ViaCancelButton_Click(object sender, RoutedEventArgs e) => _viaCancellation?.Cancel();

    private void OpenViaDbFolderButton_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            var directory = Path.GetDirectoryName(_viaBackupStore.DatabasePath) ?? ViaBackupStore.GetDefaultDatabaseDirectory();
            if (!Directory.Exists(directory))
            {
                Directory.CreateDirectory(directory);
            }

            Process.Start(new ProcessStartInfo("explorer.exe", directory) { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, $"Unable to open database folder:\n{ex.Message}", "Error", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private bool ConfirmExclusiveHidAccess(string actionLabel)
    {
        if (!SignalRgbManager.IsSignalRgbRunning(out _))
        {
            return true;
        }

        var result = MessageBox.Show(
            this,
            $"SignalRGB is currently running. Simultaneous HID writers can corrupt VIA readback/writes while {actionLabel}.\n\n" +
            "Close SignalRGB first for safe exclusive access, or click Yes to continue anyway.",
            "SignalRGB Is Running",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning,
            MessageBoxResult.No);

        return result == MessageBoxResult.Yes;
    }

    private bool ShowRenameBackupDialog(string currentName, string currentNotes, out string newName, out string newNotes)
    {
        var dialog = new Window
        {
            Title = "Rename VIA Backup",
            Width = 440,
            Height = 250,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            ResizeMode = ResizeMode.NoResize,
            Owner = this,
            Background = new SolidColorBrush(Color.FromRgb(244, 246, 250)),
            FontFamily = FontFamily
        };

        var nameBox = new TextBox
        {
            Text = currentName,
            Height = 34,
            Padding = new Thickness(8, 6, 8, 6),
            VerticalContentAlignment = VerticalAlignment.Center
        };
        var notesBox = new TextBox
        {
            Text = currentNotes,
            Height = 34,
            Padding = new Thickness(8, 6, 8, 6),
            VerticalContentAlignment = VerticalAlignment.Center
        };

        var saveButton = new Button
        {
            Content = "Save",
            IsDefault = true,
            MinWidth = 90,
            Margin = new Thickness(0, 0, 8, 0),
            Style = (Style)FindResource("PrimaryButton")
        };
        saveButton.Click += (_, _) =>
        {
            if (string.IsNullOrWhiteSpace(nameBox.Text))
            {
                MessageBox.Show(dialog, "Backup name cannot be empty.", "Validation", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }

            dialog.DialogResult = true;
            dialog.Close();
        };

        var cancelButton = new Button
        {
            Content = "Cancel",
            IsCancel = true,
            MinWidth = 90,
            Style = (Style)FindResource("SecondaryButton")
        };

        var buttonPanel = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right,
            Margin = new Thickness(0, 18, 0, 0)
        };
        buttonPanel.Children.Add(saveButton);
        buttonPanel.Children.Add(cancelButton);

        var content = new StackPanel { Margin = new Thickness(20) };
        content.Children.Add(new TextBlock { Text = "Backup Name", FontSize = 12, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 4) });
        content.Children.Add(nameBox);
        content.Children.Add(new TextBlock { Text = "Notes", FontSize = 12, FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 12, 0, 4) });
        content.Children.Add(notesBox);
        content.Children.Add(buttonPanel);
        dialog.Content = content;

        nameBox.SelectAll();
        nameBox.Focus();

        if (dialog.ShowDialog() == true)
        {
            newName = nameBox.Text.Trim();
            newNotes = notesBox.Text.Trim();
            return true;
        }

        newName = currentName;
        newNotes = currentNotes;
        return false;
    }

    private void AppendViaLog(string message)
    {
        ViaLogTextBox.AppendText($"[{DateTime.Now:HH:mm:ss}] {message}{Environment.NewLine}");
        ViaLogTextBox.ScrollToEnd();
    }

    #endregion
}
