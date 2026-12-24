import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { packetStats } from './packetStats';

async function measure(file: File) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const [video, audio] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
    const other = audio ? (await input.getAudioTracks()).filter((track) => track !== audio) : [];
    return await packetStats(video, audio, other);
  } finally {
    input.dispose();
  }
}

self.onmessage = ({ data }: MessageEvent<File>) => {
  void measure(data)
    .then((result) => self.postMessage(result))
    .catch(() => self.postMessage(null));
};
self.onmessageerror = () => self.postMessage(null);
