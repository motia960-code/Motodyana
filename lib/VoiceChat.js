
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  PermissionsAndroid,
  Platform,
} from 'react-native';

import {
  RTCPeerConnection,
  RTCIceCandidate,
  RTCSessionDescription,
  mediaDevices,
  RTCView,
} from 'react-native-webrtc';

export default function VoiceChat({ supabase, roomId, userId }) {
  const [active, setActive] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [remoteStream, setRemoteStream] = useState(null);
  const [status, setStatus] = useState('Не подключено');

  const localStream = useRef(null);
  const peer = useRef(null);
  const channel = useRef(null);
  const remoteId = useRef(null);
  const pendingCandidates = useRef([]);

  useEffect(() => {
    return () => {
      stopCall();
    };
  }, []);

  async function requestPermissions() {
    if (Platform.OS !== 'android') return true;

    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      PermissionsAndroid.PERMISSIONS.CAMERA,
    ]);

    return (
      result[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] ===
        PermissionsAndroid.RESULTS.GRANTED &&
      result[PermissionsAndroid.PERMISSIONS.CAMERA] ===
        PermissionsAndroid.RESULTS.GRANTED
    );
  }

  async function sendSignal(data) {
    if (!channel.current) return;

    await channel.current.send({
      type: 'broadcast',
      event: 'signal',
      payload: {
        from: userId,
        to: remoteId.current,
        data,
      },
    });
  }

  async function createPeer() {
    if (peer.current) return peer.current;

    const pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
      ],
    });

    peer.current = pc;

    localStream.current?.getTracks().forEach(track => {
      pc.addTrack(track, localStream.current);
    });

    pc.onicecandidate = event => {
      if (event.candidate) {
        sendSignal({
          type: 'candidate',
          candidate: event.candidate,
        });
      }
    };

    pc.ontrack = event => {
      if (event.streams?.[0]) {
        setRemoteStream(event.streams[0]);
      }
    };

    pc.onconnectionstatechange = () => {
      setStatus(pc.connectionState);
    };

    return pc;
  }

  async function flushCandidates(pc) {
    const candidates = [...pendingCandidates.current];
    pendingCandidates.current = [];

    for (const candidate of candidates) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    }
  }

  async function handleSignal(payload) {
    if (!payload || payload.to !== userId) return;

    remoteId.current = payload.from;

    const pc = await createPeer();
    const data = payload.data;

    if (data.type === 'offer') {
      await pc.setRemoteDescription(
        new RTCSessionDescription(data.description)
      );

      await flushCandidates(pc);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await sendSignal({
        type: 'answer',
        description: answer,
      });
    }

    if (data.type === 'answer') {
      await pc.setRemoteDescription(
        new RTCSessionDescription(data.description)
      );

      await flushCandidates(pc);
    }

    if (data.type === 'candidate') {
      if (pc.remoteDescription) {
        await pc.addIceCandidate(
          new RTCIceCandidate(data.candidate)
        );
      } else {
        pendingCandidates.current.push(data.candidate);
      }
    }
  }

  async function startCall() {
    try {
      setStatus('Запрашиваем разрешения...');

      const granted = await requestPermissions();

      if (!granted) {
        setStatus('Нужны разрешения камеры и микрофона');
        return;
      }

      localStream.current = await mediaDevices.getUserMedia({
        audio: true,
        video: true,
      });

      setActive(true);
      setStatus('Ожидаем второго участника...');

      const pc = await createPeer();

      channel.current = supabase.channel(
        `room:${roomId}`,
        {
          config: {
            private: true,
            broadcast: { self: false },
          },
        }
      );

      channel.current
        .on('broadcast', { event: 'signal' }, ({ payload }) => {
          handleSignal(payload).catch(error => {
            console.error('Signal error:', error);
          });
        })
        .on('presence', { event: 'sync' }, async () => {
          const state = channel.current.presenceState();
          const peers = Object.keys(state).filter(id => id !== userId);

          if (
            peers.length > 0 &&
            !remoteId.current &&
            userId < peers[0]
          ) {
            remoteId.current = peers[0];

            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);

            await sendSignal({
              type: 'offer',
              description: offer,
            });
          }
        })
        .subscribe(async result => {
          if (result === 'SUBSCRIBED') {
            await channel.current.track({
              user_id: userId,
              online_at: new Date().toISOString(),
            });
          }
        });
    } catch (error) {
      console.error(error);
      setStatus('Ошибка подключения');
      stopCall();
    }
  }

  async function stopCall() {
    localStream.current?.getTracks().forEach(track => track.stop());
    localStream.current = null;

    peer.current?.close();
    peer.current = null;

    if (channel.current) {
      await supabase.removeChannel(channel.current);
      channel.current = null;
    }

    remoteId.current = null;
    pendingCandidates.current = [];

    setRemoteStream(null);
    setActive(false);
    setStatus('Не подключено');
  }

  function toggleMic() {
    const next = !micOn;
    localStream.current?.getAudioTracks().forEach(track => {
      track.enabled = next;
    });
    setMicOn(next);
  }

  function toggleCamera() {
    const next = !cameraOn;
    localStream.current?.getVideoTracks().forEach(track => {
      track.enabled = next;
    });
    setCameraOn(next);
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>МОТОДЯНА</Text>
      <Text style={styles.status}>{status}</Text>

      {active && localStream.current && (
        <RTCView
          streamURL={localStream.current.toURL()}
          style={styles.video}
          objectFit="cover"
          mirror
        />
      )}

      {remoteStream && (
        <RTCView
          streamURL={remoteStream.toURL()}
          style={styles.video}
          objectFit="cover"
        />
      )}

      <View style={styles.controls}>
        {!active ? (
          <Pressable style={styles.button} onPress={startCall}>
            <Text style={styles.buttonText}>Начать звонок</Text>
          </Pressable>
        ) : (
          <>
            <Pressable style={styles.button} onPress={toggleMic}>
              <Text style={styles.buttonText}>
                {micOn ? 'Микрофон: вкл.' : 'Микрофон: выкл.'}
              </Text>
            </Pressable>

            <Pressable style={styles.button} onPress={toggleCamera}>
              <Text style={styles.buttonText}>
                {cameraOn ? 'Камера: вкл.' : 'Камера: выкл.'}
              </Text>
            </Pressable>

            <Pressable
              style={[styles.button, styles.endButton]}
              onPress={stopCall}
            >
              <Text style={styles.buttonText}>Завершить</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#0B0813',
    padding: 16,
    borderRadius: 18,
    gap: 12,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: 'bold',
  },
  status: {
    color: '#B9A8D8',
  },
  video: {
    width: '100%',
    height: 190,
    backgroundColor: '#211832',
    borderRadius: 14,
  },
  controls: {
    gap: 10,
  },
  button: {
    backgroundColor: '#7546B8',
    padding: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  endButton: {
    backgroundColor: '#A83248',
  },
  buttonText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
  },
});
