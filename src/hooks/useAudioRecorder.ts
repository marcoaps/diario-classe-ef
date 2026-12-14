import { useCallback, useEffect, useRef, useState } from 'react';

const LIMITE_PADRAO_S = 120;

/** Escolhe o formato que o navegador sabe gravar (webm/opus no Chrome/Android, mp4 no Safari/iOS). */
export function detectarMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidatos = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidatos.find(t => MediaRecorder.isTypeSupported(t)) ?? '';
}

export function useAudioRecorder(limiteSegundos = LIMITE_PADRAO_S) {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const liberarMicrofone = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
  }, []);

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
    else liberarMicrofone();
  }, [liberarMicrofone]);

  const startRecording = useCallback(async () => {
    setError(null);
    setAudioBlob(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Este navegador não permite gravar áudio. Digite o relato manualmente.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = detectarMimeType();
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = () => {
        const tipo = rec.mimeType || mimeType || 'audio/webm';
        setAudioBlob(new Blob(chunksRef.current, { type: tipo }));
        setIsRecording(false);
        liberarMicrofone();
      };
      recorderRef.current = rec;
      rec.start();
      setRecordingTime(0);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordingTime(t => {
          if (t + 1 >= limiteSegundos) stopRecording();
          return t + 1;
        });
      }, 1000);
    } catch (e: any) {
      liberarMicrofone();
      setError(
        e?.name === 'NotAllowedError'
          ? 'Permissão do microfone negada. Libere o microfone no navegador ou digite o relato.'
          : 'Não consegui acessar o microfone. Digite o relato manualmente.'
      );
    }
  }, [limiteSegundos, liberarMicrofone, stopRecording]);

  const resetRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') { rec.onstop = null; rec.stop(); }
    liberarMicrofone();
    setIsRecording(false);
    setRecordingTime(0);
    setAudioBlob(null);
    setError(null);
  }, [liberarMicrofone]);

  useEffect(() => () => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') { rec.onstop = null; rec.stop(); }
    liberarMicrofone();
  }, [liberarMicrofone]);

  return { isRecording, recordingTime, audioBlob, error, startRecording, stopRecording, resetRecording };
}
