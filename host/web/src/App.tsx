import React, { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { AppProvider, useApp } from './state/appStore';
import { TopBar } from './components/TopBar';
import { WelcomeScreen } from './components/WelcomeScreen';
import { KeymapView } from './components/KeymapView';
import { LightingView } from './components/LightingView';
import { MacrosView } from './components/MacrosView';
import { ProfilesView } from './components/ProfilesView';
import { KeyTesterView } from './components/KeyTesterView';
import { SaveProgressModal } from './components/SaveProgressModal';

export const StudioContent: React.FC = () => {
  const {
    connectionStatus,
    activeTab,
    needsDeviceJson,
    transport,
    importDeviceDefinitionJson,
  } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [jsonErr, setJsonErr] = useState<string | null>(null);

  const handleLoadMissingDef = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setJsonErr(null);
    try {
      await importDeviceDefinitionJson(await file.text());
    } catch (err) {
      setJsonErr(err instanceof Error ? err.message : 'Failed to load VIA JSON.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="app-shell">
      <TopBar />

      {connectionStatus !== 'connected' ? (
        <WelcomeScreen />
      ) : needsDeviceJson ? (
        <div className="welcome-wrap">
          <div className="welcome-card">
            <h2 style={{ marginTop: 0 }}>Load VIA Definition for {transport?.device.productName}</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              Connected to generic VIA device (<code>
                {transport?.device.vendorId.toString(16).padStart(4, '0')}:
                {transport?.device.productId.toString(16).padStart(4, '0')}
              </code>). Import its VIA v2/v3 JSON file once — it will be saved locally for future connections.
            </p>
            {jsonErr && (
              <p style={{ color: 'var(--danger)', fontSize: '0.85rem' }}>{jsonErr}</p>
            )}
            <button type="button" className="btn btn-primary" onClick={() => fileRef.current?.click()}>
              <Upload size={15} /> Choose VIA JSON Definition
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.JSON"
              style={{ display: 'none' }}
              onChange={(e) => void handleLoadMissingDef(e)}
            />
          </div>
        </div>
      ) : (
        <>
          {activeTab === 'keymap' && <KeymapView />}
          {activeTab === 'lighting' && <LightingView />}
          {activeTab === 'macros' && <MacrosView />}
          {activeTab === 'profiles' && <ProfilesView />}
          {activeTab === 'tester' && <KeyTesterView />}
        </>
      )}

      <SaveProgressModal />
    </div>
  );
};

export const App: React.FC = () => (
  <AppProvider>
    <StudioContent />
  </AppProvider>
);

export default App;
