
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  SafeAreaView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { WebView } from 'react-native-webview';
import { supabase } from './lib/supabase';
import VoiceChat from './lib/VoiceChat';

const COLORS = {
  bg: '#0B0813',
  panel: '#171222',
  panel2: '#211832',
  purple: '#8655CF',
  text: '#FFFFFF',
  muted: '#A99BBE',
  red: '#B83C55',
};

export default function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [screen, setScreen] = useState('auth');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const [roomName, setRoomName] = useState('Наша комната');
  const [roomCode, setRoomCode] = useState('');
  const [room, setRoom] = useState(null);

  const [messages, setMessages] = useState([]);
  const [messageText, setMessageText] = useState('');

  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaType, setMediaType] = useState('youtube');
  const [playerHtml, setPlayerHtml] = useState('');
  const [playing, setPlaying] = useState(false);
  const [playbackPosition, setPlaybackPosition] = useState(0);

  const webview = useRef(null);
  const scrollRef = useRef(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) console.log(error.message);
      setSession(data?.session || null);
      setLoading(false);
      if (data?.session) setScreen('home');
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setScreen(newSession ? 'home' : 'auth');
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!room?.id) return;

    loadMessages();

    const channel = supabase
      .channel(`motodyana-room-${room.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
        },
        payload => {
          if (payload.eventType === 'INSERT') {
            if (payload.new.room_id === room.id) {
              setMessages(previous => {
                if (previous.some(item => item.id === payload.new.id)) {
                  return previous;
                }
                return [...previous, payload.new];
              });
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'playback_state',
          filter: `room_id=eq.${room.id}`,
        },
        payload => {
          if (payload.new?.room_id === room.id) {
            applyRemotePlayback(payload.new);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [room?.id]);

  async function loadMessages() {
    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .eq('room_id', room.id)
      .order('created_at', { ascending: true })
      .limit(100);

    if (error) {
      console.log('Messages:', error.message);
      return;
    }

    setMessages(data || []);
  }

  async function signIn() {
    if (!email.trim() || !password) {
      Alert.alert('МОТОДЯНА', 'Заполни почту и пароль.');
      return;
    }

    setBusy(true);

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    setBusy(false);

    if (error) Alert.alert('Ошибка входа', error.message);
  }

  async function signUp() {
    if (!email.trim() || !password) {
      Alert.alert('МОТОДЯНА', 'Заполни почту и пароль.');
      return;
    }

    if (password.length < 6) {
      Alert.alert('МОТОДЯНА', 'Пароль должен содержать минимум 6 символов.');
      return;
    }

    setBusy(true);

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
    });

    setBusy(false);

    if (error) {
      Alert.alert('Ошибка регистрации', error.message);
    } else if (!data.session) {
      Alert.alert(
        'Проверь почту',
        'Возможно, нужно подтвердить регистрацию по ссылке из письма.'
      );
    }
  }

  async function logout() {
    await leaveRoom();
    await supabase.auth.signOut();
    setSession(null);
    setScreen('auth');
  }

  function generateCode() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
  }

  async function createRoom() {
    if (!session?.user) return;

    setBusy(true);

    const code = generateCode();

    const { data, error } = await supabase
      .from('rooms')
      .insert({
        code,
        name: roomName.trim() || 'Наша комната',
        owner_id: session.user.id,
      })
      .select()
      .single();

    if (error) {
      setBusy(false);
      Alert.alert('Ошибка создания комнаты', error.message);
      return;
    }

    const { error: memberError } = await supabase
      .from('room_members')
      .insert({
        room_id: data.id,
        user_id: session.user.id,
      });

    if (memberError) {
      setBusy(false);
      Alert.alert('Ошибка подключения', memberError.message);
      return;
    }

    setBusy(false);
    setRoom(data);
    setMessages([]);
    setScreen('room');
  }

  async function joinRoom() {
    if (!roomCode.trim() || !session?.user) {
      Alert.alert('МОТОДЯНА', 'Введи код комнаты.');
      return;
    }

    setBusy(true);

    const { data, error } = await supabase
      .from('rooms')
      .select('*')
      .eq('code', roomCode.trim().toUpperCase())
      .maybeSingle();

    if (error || !data) {
      setBusy(false);
      Alert.alert('Комната не найдена', error?.message || 'Проверь код.');
      return;
    }

    const { error: memberError } = await supabase
      .from('room_members')
      .upsert(
        {
          room_id: data.id,
          user_id: session.user.id,
        },
        { onConflict: 'room_id,user_id' }
      );

    setBusy(false);

    if (memberError) {
      Alert.alert('Ошибка подключения', memberError.message);
      return;
    }

    setRoom(data);
    setMessages([]);
    setScreen('room');
  }

  async function leaveRoom() {
    setRoom(null);
    setMessages([]);
    setPlayerHtml('');
    setMediaUrl('');
    setScreen('home');
  }

  async function sendMessage() {
    if (!messageText.trim() || !room || !session?.user) return;

    const content = messageText.trim();
    setMessageText('');

    const { error } = await supabase
      .from('messages')
      .insert({
        room_id: room.id,
        user_id: session.user.id,
        content,
      });

    if (error) {
      setMessageText(content);
      Alert.alert('Не отправлено', error.message);
    }
  }

  function youtubeId(url) {
    const patterns = [
      /youtu\.be\/([^?&/]+)/,
      /youtube\.com\/watch\?v=([^?&]+)/,
      /youtube\.com\/embed\/([^?&/]+)/,
      /youtube\.com\/shorts\/([^?&/]+)/,
    ];

    for (const pattern of patterns) {
      const match = url.match(pattern);
      if (match) return match[1];
    }

    return null;
  }

  function makePlayerHtml(url, type) {
    if (type === 'youtube') {
      const id = youtubeId(url);

      if (!id) {
        Alert.alert('Ошибка', 'Не удалось распознать ссылку YouTube.');
        return null;
      }

      return `
        <!DOCTYPE html>
        <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <style>
            * { margin: 0; padding: 0; }
            html, body { background: #000; width: 100%; height: 100%; }
            #player { width: 100%; height: 100%; }
          </style>
        </head>
        <body>
          <div id="player"></div>
          <script>
            var tag = document.createElement('script');
            tag.src = 'https://www.youtube.com/iframe_api';
            document.head.appendChild(tag);

            var player;

            function onYouTubeIframeAPIReady() {
              player = new YT.Player('player', {
                width: '100%',
                height: '100%',
                videoId: '${id}',
                playerVars: {
                  playsinline: 1,
                  controls: 1,
                  rel: 0
                }
              });
            }

            function receiveCommand(command) {
              if (!player) return;
              if (command.type === 'play') player.playVideo();
              if (command.type === 'pause') player.pauseVideo();
              if (command.type === 'seek') player.seekTo(command.position, true);
            }

            document.addEventListener('message', function(e) {
              receiveCommand(JSON.parse(e.data));
            });

            window.addEventListener('message', function(e) {
              receiveCommand(JSON.parse(e.data));
            });
          </script>
        </body>
        </html>
      `;
    }

    const safeUrl = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
          html, body { margin: 0; padding: 0; background: #000; height: 100%; }
          video { width: 100%; height: 100%; }
        </style>
      </head>
      <body>
        <video id="video" controls playsinline src="${safeUrl}"></video>
        <script>
          var video = document.getElementById('video');

          function receiveCommand(command) {
            if (command.type === 'play') video.play();
            if (command.type === 'pause') video.pause();
            if (command.type === 'seek') video.currentTime = command.position;
          }

          document.addEventListener('message', function(e) {
            receiveCommand(JSON.parse(e.data));
          });

          window.addEventListener('message', function(e) {
            receiveCommand(JSON.parse(e.data));
          });
        </script>
      </body>
      </html>
    `;
  }

  async function startMedia() {
    if (!mediaUrl.trim()) {
      Alert.alert('МОТОДЯНА', 'Вставь ссылку на видео.');
      return;
    }

    const html = makePlayerHtml(mediaUrl.trim(), mediaType);
    if (!html) return;

    setPlayerHtml(html);

    await updatePlayback({
      media_url: mediaUrl.trim(),
      media_type: mediaType,
      is_playing: false,
      position: 0,
    });
  }

  async function updatePlayback(values) {
    if (!room || !session?.user) return;

    const payload = {
      room_id: room.id,
      updated_by: session.user.id,
      ...values,
    };

    const { error } = await supabase
      .from('playback_state')
      .upsert(payload, { onConflict: 'room_id' });

    if (error) {
      console.log('Playback update:', error.message);
    }
  }

  function applyRemotePlayback(state) {
    if (state.media_url && state.media_url !== mediaUrl) {
      setMediaUrl(state.media_url);
      setMediaType(state.media_type || 'youtube');

      const html = makePlayerHtml(
        state.media_url,
        state.media_type || 'youtube'
      );

      if (html) setPlayerHtml(html);
    }

    setPlaying(Boolean(state.is_playing));

    if (typeof state.position === 'number') {
      setPlaybackPosition(state.position);
    }
  }

  function sendPlayerCommand(type, position = 0) {
    const command = JSON.stringify({ type, position });

    webview.current?.postMessage(command);

    if (type === 'play') setPlaying(true);
    if (type === 'pause') setPlaying(false);

    updatePlayback({
      is_playing: type === 'play',
      position,
    });
  }

  function renderButton(label, action, secondary = false) {
    return (
      <Pressable
        style={[styles.button, secondary && styles.secondaryButton]}
        onPress={action}
        disabled={busy}
      >
        <Text style={styles.buttonText}>{label}</Text>
      </Pressable>
    );
  }

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={COLORS.purple} />
        <Text style={styles.muted}>МОТОДЯНА</Text>
      </View>
    );
  }

  if (screen === 'auth') {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style="light" />
        <View style={styles.center}>
          <Text style={styles.logo}>МОТОДЯНА</Text>
          <Text style={styles.subtitle}>ПОСЛЕДНИЙ ГАЗ</Text>

          <TextInput
            style={styles.input}
            placeholder="Электронная почта"
            placeholderTextColor={COLORS.muted}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
          />

          <TextInput
            style={styles.input}
            placeholder="Пароль"
            placeholderTextColor={COLORS.muted}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
          />

          {renderButton('ВОЙТИ', signIn)}
          {renderButton('СОЗДАТЬ АККАУНТ', signUp, true)}

          {busy && <ActivityIndicator color={COLORS.purple} />}
        </View>
      </SafeAreaView>
    );
  }

  if (screen === 'home') {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.logo}>МОТОДЯНА</Text>
          <Text style={styles.subtitle}>ПОСЛЕДНИЙ ГАЗ</Text>

          <View style={styles.card}>
            <Text style={styles.heading}>Создать комнату</Text>

            <TextInput
              style={styles.input}
              placeholder="Название комнаты"
              placeholderTextColor={COLORS.muted}
              value={roomName}
              onChangeText={setRoomName}
            />

            {renderButton('СОЗДАТЬ', createRoom)}
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>Присоединиться</Text>

            <TextInput
              style={styles.input}
              placeholder="Код комнаты"
              placeholderTextColor={COLORS.muted}
              value={roomCode}
              onChangeText={setRoomCode}
              autoCapitalize="characters"
            />

            {renderButton('ВОЙТИ В КОМНАТУ', joinRoom)}
          </View>

          {renderButton('ВЫЙТИ ИЗ АККАУНТА', logout, true)}
          {busy && <ActivityIndicator color={COLORS.purple} />}
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (screen === 'room' && room) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style="light" />

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            ref={scrollRef}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.logo}>МОТОДЯНА</Text>
            <Text style={styles.heading}>{room.name}</Text>

            <View style={styles.card}>
              <Text style={styles.muted}>КОД КОМНАТЫ</Text>
              <Text style={styles.roomCode}>{room.code}</Text>
              <Text style={styles.muted}>
                Передай этот код второму участнику.
              </Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.heading}>Совместный просмотр</Text>

              <View style={styles.switchRow}>
                <Pressable
                  style={[
                    styles.typeButton,
                    mediaType === 'youtube' && styles.typeSelected,
                  ]}
                  onPress={() => setMediaType('youtube')}
                >
                  <Text style={styles.buttonText}>YouTube</Text>
                </Pressable>

                <Pressable
                  style={[
                    styles.typeButton,
                    mediaType === 'mp4' && styles.typeSelected,
                  ]}
                  onPress={() => setMediaType('mp4')}
                >
                  <Text style={styles.buttonText}>MP4</Text>
                </Pressable>
              </View>

              <TextInput
                style={styles.input}
                placeholder={
                  mediaType === 'youtube'
                    ? 'Ссылка на YouTube'
                    : 'Прямая ссылка на MP4'
                }
                placeholderTextColor={COLORS.muted}
                value={mediaUrl}
                onChangeText={setMediaUrl}
                autoCapitalize="none"
              />

              {renderButton('ОТКРЫТЬ ВИДЕО', startMedia)}

              {playerHtml ? (
                <>
                  <View style={styles.player}>
                    <WebView
                      ref={webview}
                      source={{ html: playerHtml }}
                      javaScriptEnabled
                      domStorageEnabled
                      allowsInlineMediaPlayback
                      mediaPlaybackRequiresUserAction={false}
                      originWhitelist={['*']}
                      mixedContentMode="always"
                    />
                  </View>

                  <View style={styles.switchRow}>
                    <Pressable
                      style={styles.typeButton}
                      onPress={() => sendPlayerCommand('play')}
                    >
                      <Text style={styles.buttonText}>ИГРАТЬ</Text>
                    </Pressable>

                    <Pressable
                      style={styles.typeButton}
                      onPress={() => sendPlayerCommand('pause')}
                    >
                      <Text style={styles.buttonText}>ПАУЗА</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <Text style={styles.muted}>
                  Выбери видео, чтобы начать просмотр.
                </Text>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.heading}>Голос и видеосвязь</Text>
              <VoiceChat
                supabase={supabase}
                roomId={room.id}
                userId={session.user.id}
              />
            </View>

            <View style={styles.card}>
              <Text style={styles.heading}>Сообщения</Text>

              {messages.map((item, index) => (
                <View key={item.id || index} style={styles.message}>
                  <Text style={styles.messageAuthor}>
                    {item.user_id === session.user.id ? 'Ты' : 'Участник'}
                  </Text>
                  <Text style={styles.messageText}>{item.content}</Text>
                </View>
              ))}

              <View style={styles.chatInputRow}>
                <TextInput
                  style={[styles.input, { flex: 1, marginBottom: 0 }]}
                  placeholder="Написать сообщение..."
                  placeholderTextColor={COLORS.muted}
                  value={messageText}
                  onChangeText={setMessageText}
                  onSubmitEditing={sendMessage}
                />

                <Pressable style={styles.sendButton} onPress={sendMessage}>
                  <Text style={styles.buttonText}>➤</Text>
                </Pressable>
              </View>
            </View>

            {renderButton('ПОКИНУТЬ КОМНАТУ', leaveRoom, true)}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  loading: {
    flex: 1,
    backgroundColor: COLORS.bg,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  content: {
    padding: 18,
    paddingBottom: 40,
  },
  logo: {
    color: COLORS.text,
    fontSize: 32,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 2,
    marginTop: 18,
    marginBottom: 4,
  },
  subtitle: {
    color: COLORS.purple,
    fontSize: 12,
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: 4,
    marginBottom: 28,
  },
  heading: {
    color: COLORS.text,
    fontSize: 19,
    fontWeight: '800',
    marginBottom: 16,
  },
  muted: {
    color: COLORS.muted,
    fontSize: 13,
    marginVertical: 5,
  },
  card: {
    backgroundColor: COLORS.panel,
    borderRadius: 18,
    padding: 17,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#302440',
  },
  input: {
    backgroundColor: COLORS.panel2,
    color: COLORS.text,
    borderRadius: 12,
    paddingHorizontal: 15,
    paddingVertical: 14,
    fontSize: 15,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#38294D',
  },
  button: {
    backgroundColor: COLORS.purple,
    paddingVertical: 15,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  secondaryButton: {
    backgroundColor: COLORS.panel2,
    borderWidth: 1,
    borderColor: COLORS.purple,
  },
  buttonText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '800',
  },
  roomCode: {
    color: COLORS.text,
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: 5,
    marginVertical: 10,
  },
  switchRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  typeButton: {
    flex: 1,
    backgroundColor: COLORS.panel2,
    borderRadius: 11,
    padding: 13,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#38294D',
  },
  typeSelected: {
    backgroundColor: COLORS.purple,
    borderColor: COLORS.purple,
  },
  player: {
    width: '100%',
    height: 220,
    backgroundColor: '#000000',
    borderRadius: 12,
    overflow: 'hidden',
    marginTop: 12,
    marginBottom: 12,
  },
  message: {
    backgroundColor: COLORS.panel2,
    padding: 12,
    borderRadius: 12,
    marginBottom: 9,
  },
  messageAuthor: {
    color: COLORS.purple,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 5,
  },
  messageText: {
    color: COLORS.text,
    fontSize: 14,
  },
  chatInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  sendButton: {
    backgroundColor: COLORS.purple,
    width: 49,
    height: 49,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
