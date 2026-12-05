using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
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

    // Auto-updater state
    private readonly string _currentVersionRaw = AppVersionInfo.GetCurrentVersionRaw();
    private readonly string _currentVersionDisplay = AppVersionInfo.GetCurrentVersionDisplay();
    private GitHubReleaseInfo? _availableUpdate;
    private CancellationTokenSource? _updateCancellation;
    private bool _checkingForUpdates;
    private bool _updateOperationInProgress;
    private bool _closingForUpdate;

    public MainWindow(string? updatedFromVersion = null)
    {
        InitializeComponent();
        PluginsItemsControl.ItemsSource = _pluginViewModels;
        InstalledFilesItemsControl.ItemsSource = _installedFiles;
        ViaBackupsItemsControl.ItemsSource = _viaBackups;
        ViaDbPathTextBlock.Text = $"Backups are stored in {_viaBackupStore.DatabasePath} so they persist across installer upgrades.";
        FooterVersionTextBlock.Text = $"{_currentVersionDisplay}  •  Wobkey Crush 80 Community";
        Loaded += async (_, _) =>
        {
            LoadViaBackups();
            await LoadCatalogAsync();
            await RefreshViaDeviceAsync();

            if (!string.IsNullOrWhiteSpace(updatedFromVersion))
            {
                AppendLog($"Updated installer from {updatedFromVersion} to {_currentVersionDisplay}.");
                ShowPostUpdateBanner(updatedFromVersion);
            }

            if (_loadedCatalog?.Catalog.Updates is { Enabled: true, CheckOnStartup: true })
            {
                _ = CheckForUpdatesAsync(userInitiated: false);
            }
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
        if (_closingForUpdate)
        {
            return;
        }

        if (_busy)
        {
            var activeOperation = _flashCancellation is not null ? "firmware update" : "VIA backup/restore";
            var result = MessageBox.Show(this, $"A {activeOperation} is active. Cancel it and close the installer?", "Operation in progress", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No);
            if (result != MessageBoxResult.Yes)
            {
                e.Cancel = true;
                return;
            }

            _flashCancellation?.Cancel();
            _viaCancellation?.Cancel();
            return;
        }

        if (_updateOperationInProgress)
        {
            var result = MessageBox.Show(this, "An installer update download is in progress. Cancel it and close the installer?", "Update in progress", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No);
            if (result != MessageBoxResult.Yes)
            {
                e.Cancel = true;
                return;
            }

            _updateCancellation?.Cancel();
        }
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
        UpdateUpdateBannerButtons();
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

    #region GitHub Release Auto-Updater

    private async void CheckUpdatesButton_Click(object sender, RoutedEventArgs e) =>
        await CheckForUpdatesAsync(userInitiated: true);

    private void DismissUpdateBannerButton_Click(object sender, RoutedEventArgs e) =>
        UpdateBannerBorder.Visibility = Visibility.Collapsed;

    private void CancelUpdateButton_Click(object sender, RoutedEventArgs e) =>
        _updateCancellation?.Cancel();

    private void ViewReleaseNotesButton_Click(object sender, RoutedEventArgs e)
    {
        if (_availableUpdate is not null)
        {
            ShowReleaseNotesDialog(_availableUpdate);
        }
    }

    private async void InstallUpdateButton_Click(object sender, RoutedEventArgs e) =>
        await StartUpdateDownloadAndInstallAsync();

    private async Task CheckForUpdatesAsync(bool userInitiated)
    {
        if (_checkingForUpdates || _updateOperationInProgress || _busy)
        {
            return;
        }

        var settings = _loadedCatalog?.Catalog.Updates ?? new UpdateSettings();
        if (!settings.Enabled)
        {
            const string disabledMsg = "Automatic updates are disabled in firmware-catalog.json.";
            AppendLog(disabledMsg);
            if (userInitiated)
            {
                MessageBox.Show(this, disabledMsg, "Check for Updates", MessageBoxButton.OK, MessageBoxImage.Information);
            }

            return;
        }

        _checkingForUpdates = true;
        CheckUpdatesButton.Content = "Checking…";
        UpdateUpdateBannerButtons();

        try
        {
            using var updater = new GitHubReleaseUpdater(settings, _currentVersionRaw);
            var result = await updater.CheckForUpdateAsync();

            if (result.UpdateAvailable && result.LatestRelease is not null)
            {
                _availableUpdate = result.LatestRelease;
                ShowAvailableUpdateBanner(result);
                AppendLog(result.Message);
            }
            else
            {
                AppendLog(result.Message);
                if (userInitiated)
                {
                    MessageBox.Show(this, result.Message, "Check for Updates", MessageBoxButton.OK, MessageBoxImage.Information);
                }
            }
        }
        catch (Exception ex)
        {
            AppendLog($"Update check failed: {ex.Message}");
            if (userInitiated)
            {
                MessageBox.Show(
                    this,
                    $"Unable to check for updates:\n{ex.Message}",
                    "Update Check Failed",
                    MessageBoxButton.OK,
                    MessageBoxImage.Warning);
            }
        }
        finally
        {
            _checkingForUpdates = false;
            CheckUpdatesButton.Content = "Check for updates";
            UpdateUpdateBannerButtons();
        }
    }

    private async Task StartUpdateDownloadAndInstallAsync()
    {
        if (_busy || _updateOperationInProgress || _availableUpdate is null)
        {
            return;
        }

        var release = _availableUpdate;
        var targetVersion = AppVersion.TryParse(release.TagName, out var parsed)
            ? parsed.DisplayString
            : release.TagName;
        var isWritable = UpdateApplier.IsDirectoryWritable(_applicationDirectory);

        var confirmText =
            $"Download and install {targetVersion} (current: {_currentVersionDisplay})?\n\n" +
            "The installer will close and restart automatically after replacing its files. " +
            "Your VIA keymap backups in %LocalAppData% will be preserved.";
        if (!isWritable)
        {
            confirmText += "\n\nAdministrator permission (UAC) will be requested to update files in the current folder.";
        }

        var confirm = MessageBox.Show(
            this,
            confirmText,
            "Install Installer Update",
            MessageBoxButton.YesNo,
            MessageBoxImage.Question,
            MessageBoxResult.Yes);
        if (confirm != MessageBoxResult.Yes || _busy || _updateOperationInProgress)
        {
            return;
        }

        _updateOperationInProgress = true;
        _updateCancellation = new CancellationTokenSource();
        UpdateProgressBar.Value = 0;
        UpdateProgressTextBlock.Text = "Starting download…";
        UpdateProgressPanel.Visibility = Visibility.Visible;
        UpdateUpdateBannerButtons();

        var progress = new Progress<UpdateDownloadProgress>(p =>
        {
            UpdateProgressBar.Value = p.Percent;
            UpdateProgressTextBlock.Text = p.Status;
        });

        PreparedUpdate? prepared = null;
        try
        {
            var settings = _loadedCatalog?.Catalog.Updates ?? new UpdateSettings();
            using var updater = new GitHubReleaseUpdater(settings, _currentVersionRaw);
            prepared = await updater.DownloadAndStageAsync(release, progress, _updateCancellation.Token);

            if (_busy)
            {
                throw new InvalidOperationException("Cannot restart for update while a hardware operation is active.");
            }

            var verificationNote = prepared.ChecksumVerified
                ? $"SHA-256 verified ({prepared.ComputedSha256[..12]}…)"
                : $"SHA-256 {prepared.ComputedSha256[..12]}…";
            AppendLog($"Staged installer update {targetVersion} ({verificationNote}). Restarting to apply update…");

            var executableName = Path.GetFileName(Environment.ProcessPath);
            if (string.IsNullOrWhiteSpace(executableName))
            {
                executableName = GitHubReleaseUpdater.DefaultExecutableName;
            }

            UpdateApplier.LaunchUpdaterHelper(
                prepared,
                _applicationDirectory,
                executableName,
                _currentVersionDisplay,
                requireElevation: !isWritable);

            _closingForUpdate = true;
            Application.Current.Shutdown(0);
        }
        catch (OperationCanceledException)
        {
            AppendLog("Installer update download cancelled.");
        }
        catch (Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            AppendLog("Installer update cancelled at UAC elevation prompt.");
            TryCleanupStagingDirectory(prepared?.UpdateRootDirectory);
            MessageBox.Show(
                this,
                "Administrator permission was declined. The update was not applied.",
                "Elevation Cancelled",
                MessageBoxButton.OK,
                MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            AppendLog($"Installer update failed: {ex.Message}");
            TryCleanupStagingDirectory(prepared?.UpdateRootDirectory);
            MessageBox.Show(
                this,
                $"Unable to install update:\n{ex.Message}",
                "Update Failed",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
        finally
        {
            _updateCancellation?.Dispose();
            _updateCancellation = null;
            _updateOperationInProgress = false;
            UpdateProgressPanel.Visibility = Visibility.Collapsed;
            UpdateUpdateBannerButtons();
        }
    }

    private void ShowAvailableUpdateBanner(UpdateCheckResult result)
    {
        var release = result.LatestRelease!;
        var versionLabel = result.LatestVersion?.DisplayString ?? release.TagName;
        var sizeLabel = release.Asset.Size > 0
            ? $" • {release.Asset.Size / (1024.0 * 1024.0):F1} MB"
            : string.Empty;
        var prereleaseLabel = release.IsPrerelease ? " (Prerelease)" : string.Empty;

        UpdateBannerBorder.Background = new SolidColorBrush(Color.FromRgb(238, 242, 255));
        UpdateBannerBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(199, 210, 254));
        UpdateBannerTitleTextBlock.Foreground = new SolidColorBrush(Color.FromRgb(30, 27, 75));
        UpdateBannerTitleTextBlock.Text = $"New installer version available: {versionLabel}{prereleaseLabel}";
        UpdateBannerSubtitleTextBlock.Text = $"Current version: {result.CurrentVersionDisplay} • Package: {release.Asset.Name}{sizeLabel}";

        ViewReleaseNotesButton.Visibility = Visibility.Visible;
        InstallUpdateButton.Visibility = Visibility.Visible;
        UpdateBannerBorder.Visibility = Visibility.Visible;
        UpdateUpdateBannerButtons();
    }

    private void ShowPostUpdateBanner(string previousVersion)
    {
        UpdateBannerBorder.Background = new SolidColorBrush(Color.FromRgb(240, 253, 244));
        UpdateBannerBorder.BorderBrush = new SolidColorBrush(Color.FromRgb(187, 247, 208));
        UpdateBannerTitleTextBlock.Foreground = new SolidColorBrush(Color.FromRgb(21, 128, 61));
        UpdateBannerTitleTextBlock.Text = $"Updated to {_currentVersionDisplay}";
        UpdateBannerSubtitleTextBlock.Text = $"Successfully updated from {previousVersion}. Your VIA keymap backups were preserved.";

        ViewReleaseNotesButton.Visibility = Visibility.Collapsed;
        InstallUpdateButton.Visibility = Visibility.Collapsed;
        UpdateProgressPanel.Visibility = Visibility.Collapsed;
        UpdateBannerBorder.Visibility = Visibility.Visible;
        UpdateUpdateBannerButtons();
    }

    private void UpdateUpdateBannerButtons()
    {
        CheckUpdatesButton.IsEnabled = !_busy && !_checkingForUpdates && !_updateOperationInProgress;
        InstallUpdateButton.IsEnabled = !_busy && !_updateOperationInProgress && _availableUpdate is not null;
        ViewReleaseNotesButton.IsEnabled = !_updateOperationInProgress && _availableUpdate is not null;
        CancelUpdateButton.Visibility = _updateOperationInProgress ? Visibility.Visible : Visibility.Collapsed;
        DismissUpdateBannerButton.IsEnabled = !_updateOperationInProgress;
    }

    private void ShowReleaseNotesDialog(GitHubReleaseInfo release)
    {
        var versionLabel = AppVersion.TryParse(release.TagName, out var parsed)
            ? parsed.DisplayString
            : release.TagName;
        var publishedText = release.PublishedAt.HasValue
            ? release.PublishedAt.Value.ToLocalTime().ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)
            : "Unknown date";
        var sizeText = release.Asset.Size > 0
            ? $"{release.Asset.Size / (1024.0 * 1024.0):F1} MB"
            : "Unknown size";
        var notesBody = string.IsNullOrWhiteSpace(release.Body)
            ? "No release notes were published for this release."
            : release.Body;

        var dialog = new Window
        {
            Title = $"Release Notes — {versionLabel}",
            Width = 600,
            Height = 460,
            MinWidth = 480,
            MinHeight = 340,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Owner = this,
            Background = new SolidColorBrush(Color.FromRgb(244, 246, 250)),
            FontFamily = FontFamily
        };

        var root = new Grid { Margin = new Thickness(20) };
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var header = new StackPanel { Margin = new Thickness(0, 0, 0, 12) };
        header.Children.Add(new TextBlock
        {
            Text = string.IsNullOrWhiteSpace(release.Name) ? versionLabel : release.Name,
            FontSize = 16,
            FontWeight = FontWeights.SemiBold
        });
        header.Children.Add(new TextBlock
        {
            Text = $"Tag: {release.TagName} • Published: {publishedText} • Asset: {release.Asset.Name} ({sizeText})",
            FontSize = 12,
            Foreground = (Brush)FindResource("MutedBrush"),
            Margin = new Thickness(0, 4, 0, 0),
            TextWrapping = TextWrapping.Wrap
        });
        Grid.SetRow(header, 0);
        root.Children.Add(header);

        var notesBox = new TextBox
        {
            Text = notesBody,
            IsReadOnly = true,
            TextWrapping = TextWrapping.Wrap,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            Background = Brushes.White,
            BorderBrush = (Brush)FindResource("CardBorderBrush"),
            BorderThickness = new Thickness(1),
            Padding = new Thickness(12),
            FontFamily = new FontFamily("Segoe UI"),
            FontSize = 13
        };
        Grid.SetRow(notesBox, 1);
        root.Children.Add(notesBox);

        var buttonRow = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right,
            Margin = new Thickness(0, 14, 0, 0)
        };

        var openGitHubButton = new Button
        {
            Content = "Open on GitHub",
            Style = (Style)FindResource("SecondaryButton"),
            IsEnabled = GitHubReleaseUpdater.ValidateReleasePageUrl(release.HtmlUrl),
            Margin = new Thickness(0, 0, 8, 0)
        };
        openGitHubButton.Click += (_, _) =>
        {
            if (GitHubReleaseUpdater.ValidateReleasePageUrl(release.HtmlUrl))
            {
                Process.Start(new ProcessStartInfo(release.HtmlUrl) { UseShellExecute = true });
            }
        };

        var startInstallFromDialog = false;
        var installButton = new Button
        {
            Content = "Download & install",
            Style = (Style)FindResource("PrimaryButton"),
            IsEnabled = !_busy && !_updateOperationInProgress,
            Margin = new Thickness(0, 0, 8, 0)
        };
        installButton.Click += (_, _) =>
        {
            startInstallFromDialog = true;
            dialog.Close();
        };

        var closeButton = new Button
        {
            Content = "Close",
            IsCancel = true,
            Style = (Style)FindResource("SecondaryButton")
        };

        buttonRow.Children.Add(openGitHubButton);
        buttonRow.Children.Add(installButton);
        buttonRow.Children.Add(closeButton);
        Grid.SetRow(buttonRow, 2);
        root.Children.Add(buttonRow);

        dialog.Content = root;
        dialog.ShowDialog();

        if (startInstallFromDialog)
        {
            _ = StartUpdateDownloadAndInstallAsync();
        }
    }

    private static void TryCleanupStagingDirectory(string? updateRootDirectory)
    {
        if (string.IsNullOrWhiteSpace(updateRootDirectory))
        {
            return;
        }

        try
        {
            if (Directory.Exists(updateRootDirectory))
            {
                Directory.Delete(updateRootDirectory, recursive: true);
            }
        }
        catch
        {
            // Best-effort cleanup.
        }
    }

    #endregion
}
