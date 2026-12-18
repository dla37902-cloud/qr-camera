import {useEffect, useState} from 'react';
import QrDashboard from './components/QrDashboard';
import SelfieCapture from './components/SelfieCapture';
import type {FrameShape} from './types';
import {
  generateSessionId,
  getOrCreateSessionId,
  parseCaptureFromUrl,
  saveSessionId,
} from './utils/session';

const FIXED_DURATION_SEC = 10;

export default function App() {
  const initialCapture = parseCaptureFromUrl();

  const [mode, setMode] = useState<'dashboard' | 'capture'>(
    initialCapture ? 'capture' : 'dashboard'
  );
  const [sessionId, setSessionId] = useState<string>(
    initialCapture?.sessionId ?? getOrCreateSessionId()
  );
  const [shape, setShape] = useState<FrameShape>(initialCapture?.shape ?? 'oval');

  useEffect(() => {
    const onPopState = () => {
      const parsed = parseCaptureFromUrl();
      if (parsed) {
        setSessionId(parsed.sessionId);
        setShape(parsed.shape);
        setMode('capture');
      } else {
        setMode('dashboard');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleOpenCamera = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('session', sessionId);
    url.searchParams.set('shape', shape);
    url.searchParams.set('dur', String(FIXED_DURATION_SEC));
    window.history.pushState({}, '', url.toString());
    setMode('capture');
  };

  const handleExitCamera = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('session');
    url.searchParams.delete('shape');
    url.searchParams.delete('dur');
    url.searchParams.delete('captura');
    window.history.pushState({}, '', url.toString());
    setMode('dashboard');
  };

  const handleNewSession = () => {
    const nextId = generateSessionId();
    saveSessionId(nextId);
    setSessionId(nextId);
  };

  if (mode === 'capture') {
    return (
      <SelfieCapture
        sessionId={sessionId}
        initialShape={shape}
        durationSec={FIXED_DURATION_SEC}
        onExit={handleExitCamera}
      />
    );
  }

  return (
    <QrDashboard
      sessionId={sessionId}
      shape={shape}
      onChangeShape={setShape}
      onNewSession={handleNewSession}
      onOpenCamera={handleOpenCamera}
    />
  );
}
