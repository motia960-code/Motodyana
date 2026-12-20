
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { supabase } from './lib/supabase';
import VoiceChat from './lib/VoiceChat';

const COLORS = {
  bg: '#0B0813',
  panel: '#171222',
  panel2: '#211832',
  purple: '#8955D8',
  purple2: '#6339A5',
  text: '#FFFFFF',
  muted: '#A99CB9',
  red: '#C94D62',
  border: '#302440',
};

export default function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [screen, setScreen] = useState('home');
  const [room, setRoom] = useState(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');

  const [roomCode, setRoomCode] = useState('');
  const [roomName, setRoomName] = useState('');

  const [messages, setMessages] = useState([]);
  const [message, setMessage] = useState('');

  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaType, setMediaType] = useState('youtube');
  const [playback, setPlayback] = useState({
    position_seconds: 0,
    is_playing: false,
  });

  const chatScroll = useRef(null);
  const playerChannel = useRef(null);
  const chatChannel = useRef(null);
  const playbackTimer = useRef(null);

  const user = session?.user;

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data, error }) => {
      if (!mounted) return;
      if (error) console.log(error);
      setSession(data?.session ?? null);
      setLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        setSession(nextSession);
      }
    );

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!room?.id || !user?.id) return;

    loadRoomData();
    subscribeChat();
    subscribePlayback();

    return () => {
      if (chatChannel.current) {
        supabase.removeChannel(chatChannel.current);
        chatChannel.current = null;
      }

      if (playerChannel.current) {
        supabase.removeChannel(playerChannel.current);
        playerChannel.current = null;
      }

      clearInterval(playbackTimer.current);
    };
  }, [room?.id, user?.id]);

  async function loadRoomData() {
    const { data: chatData, error: chatError } = await supabase
      .from('messages')
      .select('*')
      .eq('room_id', room.id)
      .order('created_at', { ascending: true })
      .limit(100);

    if (!chatError) setMessages(chatData || []);

    const { data: stateData, error: stateError } = await supabase
      .from('playback_state')
      .select('*')
      .eq('room_id', room.id)
      .maybeSingle();

    if (!stateError && stateData) {
      setPlayback(stateData);
      setMediaUrl(stateData.media_url || '');
      setMediaType(stateData.media_type || 'youtube');
    }
  }

  function subscribeChat() {
    chatChannel.current = supabase
      .channel(`chat:${room.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `room_id=eq.${room.id}`,
        },
        payload => {
          setMessages(previous => {
            if (previous.some(item => item.id === payload.new.id)) {
              return previous;
            }
            return [...previous, payload.new];
          });
        }
      )
      .subscribe();
  }

  function subscribePlayback() {
    playerChannel.current = supabase
      .channel(`playback:${room.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'playback_state',
          filter: `room_id=eq.${room.id}`,
        },
        payload => {
          if (payload.new) {
            setPlayback(payload.new);
            setMediaUrl(payload.new.media_url || '');
            setMediaType(payload.new.media_type || 'youtube');
          }
        }
      )
      .subscribe();
  }

  async function signIn() {
    if (!email.trim() || !password) {
      return Alert.alert('Ошибка', 'Заполни почту и пароль.');
    }

    setLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    setLoading(false);

    if (error) Alert.alert('Ошибка входа', error.message);
  }

  async function signUp() {
    if (!email.trim() || password.length < 6) {
      return Alert.alert(
        'Ошибка',
        'Укажи почту и пароль минимум из 6 символов.'
      );
    }

    setLoading(true);

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          username: username.trim() || email.split('@')[0],
        },
      },
    });

    setLoading(false);

    if (error) {
      return Alert.alert('Ошибка регистрации', error.message);
    }

    if (!data.session) {
      Alert.alert(
        'Почти готово',
        'Подтверди почту, затем войди в аккаунт.'
      );
    }
  }

  async function signOut() {
    await leaveRoom();
    await supabase.auth.signOut();
    setScreen('home');
  }

  async function createRoom() {
    if (!roomName.trim()) {
      return Alert.alert('Комната', 'Введи название комнаты.');
    }

    const code = Math.random().toString(36).slice(2, 8).toUpperCase();

    const { data, error } = await supabase
      .from('rooms')
      .insert({
        name: roomName.trim(),
        code,
        owner_id: user.id,
      })
      .select()
      .single();

    if (error) {
      return Alert.alert('Ошибка', error.message);
    }

    const { error: memberError } = await supabase
      .from('room_members')
      .insert({
        room_id: data.id,
        user_id: user.id,
      });

    if (memberError) {
      return Alert.alert('Ошибка комнаты', memberError.message);
    }

    await openRoom(data);
  }

  async function joinRoom() {
    if (!roomCode.trim()) {
      return Alert.alert('Комната', 'Введи код приглашения.');
    }

    const { data, error } = await supabase
      .from('rooms')
      .select('*')
      .eq('code', roomCode.trim().toUpperCase())
      .maybeSingle();

    if (error || !data) {
      return Alert.alert('Не найдено', 'Комната с таким кодом не найдена.');
    }

    const { error: memberError } = await supabase
      .from('room_members')
      .upsert(
        {
          room_id: data.id,
          user_id: user.id,
        },
        {
          onConflict: 'room_id,user_id',
        }
      );

    if (memberError) {
      return Alert.alert('Ошибка', memberError.message);
    }

    await openRoom(data);
  }

  async function openRoom(data) {
    setRoom(data);
    setMessages([]);
    setScreen('room');

    await supabase
      .from('playback_state')
      .upsert(
        {
          room_id: data.id,
          media_type: 'youtube',
          position_seconds: 0,
          is_playing: false,
        },
        {
          onConflict: 'room_id',
          ignoreDuplicates: true,
        }
      );
  }

  async function leaveRoom() {
    clearInterval(playbackTimer.current);

    if (chatChannel.current) {
      await supabase.removeChannel(chatChannel.current);
      chatChannel.current = null;
    }

    if (playerChannel.current) {
      await supabase.removeChannel(playerChannel.current);
      playerChannel.current = null;
    }

    setRoom(null);
    setMessages([]);
    setScreen('home');
  }

  async function sendMessage() {
    const text = message.trim();
    if (!text || !room?.id) return;

    setMessage('');

    const { error } = await supabase
      .from('messages')
      .insert({
        room_id: room.id,
        user_id: user.id,
        content: text,
      });

    if (error) {
      setMessage(text);
      Alert.alert('Ошибка отправки', error.message);
    }
  }

  async function saveMedia() {
    if (!mediaUrl.trim()) {
      return Alert.alert('Видео', 'Вставь ссылку на видео.');
    }

    const { error } = await supabase
      .from('playback_state')
      .upsert(
        {
          room_id: room.id,
          media_url: mediaUrl.trim(),
          media_type: mediaType,
          position_seconds: 0,
          is_playing: false,
        },
        {
          onConflict: 'room_id',
        }
      );

    if (error) Alert.alert('Ошибка', error.message);
  }

  async function updatePlayback(isPlaying) {
    const { error } = await supabase
      .from('playback_state')
      .upsert(
        {
          room_id: room.id,
          media_url: mediaUrl,
          media_type: mediaType,
          position_seconds: playback.position_seconds || 0,
          is_playing: isPlaying,
        },
        {
          onConflict: 'room_id',
        }
      );

    if (error) Alert.alert('Ошибка', error.message);
  }

  function copyRoomCode() {
    Alert.alert('Код комнаты', room?.code || 'Нет кода');
  }

  function field(placeholder, value, onChangeText, secure = false) {
    return (
      <TextInput
        style={styles.input}
        placeholder={placeholder}
        placeholderTextColor={COLORS.muted}
        value={value}
        onChangeText={onChangeText}
        secureTextEntry={secure}
        autoCapitalize="none"
      />
    );
  }

  function button(title, onPress, secondary = false) {
    return (
      <TouchableOpacity
        style={[
          styles.button,
          secondary && styles.secondaryButton,
        ]}
        onPress={onPress}
        activeOpacity={0.8}
      >
        <Text style={styles.buttonText}>{title}</Text>
      </TouchableOpacity>
    );
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color={COLORS.purple} />
        <Text style={styles.muted}>МОТОДЯНА загружается...</Text>
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="light-content" />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.auth}
        >
          <Text style={styles.logo}>МОТОДЯНА</Text>
          <Text style={styles.subtitle}>ПОСЛЕДНИЙ ГАЗ</Text>

          <View style={styles.panel}>
            <Text style={styles.heading}>Твой аккаунт</Text>

            {field('Имя', username, setUsername)}
            {field('Электронная почта', email, setEmail)}
            {field('Пароль', password, setPassword, true)}

            {button('Войти', signIn)}
            {button('Создать аккаунт', signUp, true)}
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  if (screen === 'home') {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="light-content" />

        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.logo}>МОТОДЯНА</Text>
          <Text style={styles.subtitle}>ПОСЛЕДНИЙ ГАЗ</Text>

          <View style={styles.panel}>
            <Text style={styles.heading}>Совместный просмотр</Text>
            <Text style={styles.muted}>
              Привет, {user?.user_metadata?.username || user?.email}
            </Text>

            {field('Название комнаты', roomName, setRoomName)}
            {button('Создать комнату', createRoom)}

            <View style={styles.separator} />

            <Text style={styles.heading}>Войти в комнату</Text>
            {field('Код приглашения', roomCode, setRoomCode)}
            {button('Присоединиться', joinRoom, true)}
          </View>

          {button('Выйти из аккаунта', signOut, true)}
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (screen === 'room' && room) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="light-content" />

        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.logoSmall}>МОТОДЯНА</Text>
              <Text style={styles.muted}>{room.name}</Text>
            </View>

            <TouchableOpacity
              style={styles.leaveButton}
              onPress={leaveRoom}
            >
              <Text style={styles.buttonText}>Выйти</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.panel}>
            <Text style={styles.heading}>Комната</Text>
            <Text style={styles.code}>{room.code}</Text>
            {button('Показать код приглашения', copyRoomCode, true)}
          </View>

          <View style={styles.panel}>
            <Text style={styles.heading}>Совместный просмотр</Text>

            {field('Ссылка на YouTube или MP4', mediaUrl, setMediaUrl)}

            <View style={styles.row}>
              <TouchableOpacity
                style={[
                  styles.choice,
                  mediaType === 'youtube' && styles.choiceActive,
                ]}
                onPress={() => setMediaType('youtube')}
              >
                <Text style={styles.buttonText}>YouTube</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.choice,
                  mediaType === 'mp4' && styles.choiceActive,
                ]}
                onPress={() => setMediaType('mp4')}
              >
                <Text style={styles.buttonText}>MP4</Text>
              </TouchableOpacity>
            </View>

            {button('Установить видео', saveMedia)}

            <View style={styles.playerPlaceholder}>
              <Text style={styles.heading}>Плеер</Text>
              <Text style={styles.muted}>
                {mediaUrl
                  ? 'Ссылка сохранена для участников комнаты.'
                  : 'Добавь ссылку на видео.'}
              </Text>
              <Text style={styles.muted}>
                {mediaType.toUpperCase()}
              </Text>
            </View>

            {button(
              playback.is_playing ? 'Пауза для всех' : 'Играть для всех',
              () => updatePlayback(!playback.is_playing),
              true
            )}
          </View>

          <View style={styles.panel}>
            <Text style={styles.heading}>Голос и видео</Text>
            <VoiceChat
              supabase={supabase}
              roomId={room.id}
              userId={user.id}
            />
          </View>

          <View style={styles.panel}>
            <Text style={styles.heading}>Общий чат</Text>

            <View style={styles.chat}>
              {messages.map(item => (
                <View
                  key={item.id}
                  style={[
                    styles.message,
                    item.user_id === user.id && styles.myMessage,
                  ]}
                >
                  <Text style={styles.messageAuthor}>
                    {item.user_id === user.id ? 'Ты' : 'Участник'}
                  </Text>
                  <Text style={styles.messageText}>
                    {item.content}
                  </Text>
                </View>
              ))}
            </View>

            <View style={styles.row}>
              <TextInput
                style={[styles.input, styles.messageInput]}
                placeholder="Написать сообщение..."
                placeholderTextColor={COLORS.muted}
                value={message}
                onChangeText={setMessage}
                onSubmitEditing={sendMessage}
              />

              <TouchableOpacity
                style={styles.sendButton}
                onPress={sendMessage}
              >
                <Text style={styles.buttonText}>➤</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.center}>
      <Text style={styles.muted}>Экран не найден</Text>
      {button('На главную', () => setScreen('home'))}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  center: {
    flex: 1,
    backgroundColor: COLORS.bg,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 16,
  },
  auth: {
    flex: 1,
    justifyContent: 'center',
    padding: 22,
  },
  content: {
    padding: 18,
    paddingBottom: 45,
    gap: 16,
  },
  logo: {
    color: COLORS.text,
    fontSize: 36,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 2,
  },
  logoSmall: {
    color: COLORS.text,
    fontSize: 21,
    fontWeight: '900',
  },
  subtitle: {
    color: COLORS.purple,
    fontSize: 12,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 5,
    marginBottom: 25,
  },
  panel: {
    backgroundColor: COLORS.panel,
    borderRadius: 20,
    padding: 17,
    gap: 13,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  heading: {
    color: COLORS.text,
    fontSize: 19,
    fontWeight: '800',
  },
  muted: {
    color: COLORS.muted,
    fontSize: 13,
  },
  input: {
    backgroundColor: COLORS.panel2,
    color: COLORS.text,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    fontSize: 14,
  },
  button: {
    backgroundColor: COLORS.purple2,
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryButton: {
    backgroundColor: COLORS.panel2,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  buttonText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '800',
  },
  separator: {
    height: 1,
    backgroundColor: COLORS.border,
    marginVertical: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  leaveButton: {
    backgroundColor: COLORS.red,
    padding: 12,
    borderRadius: 10,
  },
  code: {
    color: COLORS.purple,
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: 5,
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  choice: {
    flex: 1,
    backgroundColor: COLORS.panel2,
    padding: 13,
    borderRadius: 10,
    alignItems: 'center',
  },
  choiceActive: {
    backgroundColor: COLORS.purple2,
  },
  playerPlaceholder: {
    backgroundColor: '#08060D',
    minHeight: 160,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
    gap: 8,
  },
  chat: {
    gap: 9,
    minHeight: 40,
  },
  message: {
    backgroundColor: COLORS.panel2,
    padding: 11,
    borderRadius: 12,
    alignSelf: 'flex-start',
    maxWidth: '90%',
  },
  myMessage: {
    alignSelf: 'flex-end',
    backgroundColor: COLORS.purple2,
  },
  messageAuthor: {
    color: '#D5B9FF',
    fontSize: 11,
    fontWeight: '800',
    marginBottom: 4,
  },
  messageText: {
    color: COLORS.text,
    fontSize: 14,
  },
  messageInput: {
    flex: 1,
  },
  sendButton: {
    backgroundColor: COLORS.purple2,
    padding: 15,
    borderRadius: 12,
  },
});
