
import React, { useEffect, useState } from "react";
import {
  SafeAreaView,
  View,
  Text,
  Pressable,
  TextInput,
  ScrollView,
  StatusBar,
  Alert,
  KeyboardAvoidingView,
  Platform
} from "react-native";

import { supabase, isBackendConfigured } from "./lib/supabase";

const BG = "#0B0813";
const PANEL = "#171222";
const PURPLE = "#9747FF";
const LIGHT = "#C7A5FF";
const MUTED = "#A69BB8";
const WHITE = "#FFFFFF";

function Button({ title, onPress, secondary, disabled }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={{
        backgroundColor: secondary ? "#292039" : PURPLE,
        padding: 16,
        borderRadius: 15,
        alignItems: "center",
        marginTop: 11,
        opacity: disabled ? 0.5 : 1,
        borderWidth: secondary ? 1 : 0,
        borderColor: "#483365"
      }}
    >
      <Text style={{ color: WHITE, fontSize: 15, fontWeight: "800" }}>
        {title}
      </Text>
    </Pressable>
  );
}

function Field({ label, ...props }) {
  return (
    <View style={{ marginBottom: 15 }}>
      <Text style={{ color: MUTED, marginBottom: 8, fontSize: 13 }}>
        {label}
      </Text>
      <TextInput
        {...props}
        placeholderTextColor="#756B86"
        style={{
          backgroundColor: "#0D0A15",
          borderWidth: 1,
          borderColor: "#352747",
          borderRadius: 13,
          padding: 15,
          color: WHITE,
          fontSize: 15
        }}
      />
    </View>
  );
}

export default function App() {
  const [page, setPage] = useState("home");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState(null);
  const [roomName, setRoomName] = useState("Киновечер");
  const [joinCode, setJoinCode] = useState("");
  const [room, setRoom] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return;

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
    });

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!supabase || !room?.id || !session?.user?.id) return;

    let active = true;

    supabase
      .from("messages")
      .select("id,body,user_id,created_at")
      .eq("room_id", room.id)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (active && !error) setMessages(data || []);
      });

    const channel = supabase
      .channel("room-chat-" + room.id)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `room_id=eq.${room.id}`
        },
        payload => {
          setMessages(old =>
            old.some(m => m.id === payload.new.id)
              ? old
              : [...old, payload.new]
          );
        }
      )
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [room?.id, session?.user?.id]);

  async function signUpOrIn(mode) {
    if (!supabase || !isBackendConfigured) {
      return Alert.alert("Ошибка", "Сервер недоступен.");
    }

    if (!email.trim() || !password) {
      return Alert.alert("Заполни поля", "Укажи почту и пароль.");
    }

    setBusy(true);

    try {
      const result =
        mode === "signup"
          ? await supabase.auth.signUp({
              email: email.trim(),
              password
            })
          : await supabase.auth.signInWithPassword({
              email: email.trim(),
              password
            });

      if (result.error) {
        Alert.alert("Не получилось", result.error.message);
      } else if (mode === "signup" && !result.data.session) {
        Alert.alert(
          "Подтверждение почты",
          "Проверь почту и подтверди регистрацию."
        );
      } else {
        setPage("home");
      }
    } catch (e) {
      Alert.alert("Ошибка", e.message);
    } finally {
      setBusy(false);
    }
  }

  async function createRoom() {
    if (!session) return setPage("auth");
    if (!supabase) return;

    setBusy(true);

    try {
      const code =
        "MD" + Math.random().toString(36).slice(2, 7).toUpperCase();

      const { data, error } = await supabase
        .from("rooms")
        .insert({
          name: roomName.trim() || "Киновечер",
          code,
          owner_id: session.user.id
        })
        .select()
        .single();

      if (error) throw error;

      const join = await supabase
        .from("room_members")
        .insert({
          room_id: data.id,
          user_id: session.user.id
        });

      if (join.error) throw join.error;

      setRoom(data);
      setMessages([]);
      setPage("room");
    } catch (e) {
      Alert.alert("Ошибка создания комнаты", e.message);
    } finally {
      setBusy(false);
    }
  }

  async function joinRoom() {
    if (!session) return setPage("auth");
    if (!supabase) return;

    if (!joinCode.trim()) {
      return Alert.alert("Введи код", "Нужен код приглашения.");
    }

    setBusy(true);

    try {
      const { data, error } = await supabase.rpc(
        "join_room_by_code",
        { p_code: joinCode.trim().toUpperCase() }
      );

      if (error) throw error;

      if (!data || !data.length) {
        throw new Error("Проверь код приглашения.");
      }

      setRoom(data[0]);
      setPage("room");
    } catch (e) {
      Alert.alert("Не удалось войти", e.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendMessage() {
    const body = draft.trim();

    if (!body || !room || !session || !supabase) return;

    setDraft("");

    const { error } = await supabase
      .from("messages")
      .insert({
        room_id: room.id,
        user_id: session.user.id,
        body
      });

    if (error) {
      setDraft(body);
      Alert.alert("Ошибка", error.message);
    }
  }

  async function logout() {
    if (supabase) await supabase.auth.signOut();
    setRoom(null);
    setMessages([]);
    setPage("home");
  }

  const card = {
    backgroundColor: PANEL,
    borderRadius: 20,
    padding: 18,
    marginBottom: 15,
    borderWidth: 1,
    borderColor: "#30243F"
  };

  const heading = {
    color: WHITE,
    fontSize: 26,
    fontWeight: "900"
  };

  const small = {
    color: MUTED,
    fontSize: 13,
    lineHeight: 20
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: BG }}>
      <StatusBar barStyle="light-content" backgroundColor={BG} />

      <View
        style={{
          paddingHorizontal: 20,
          paddingVertical: 15,
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          borderBottomWidth: 1,
          borderBottomColor: "#241B31"
        }}
      >
        <Text style={{ color: WHITE, fontSize: 22, fontWeight: "900" }}>
          МОТО<Text style={{ color: PURPLE }}>ДЯНА</Text>
        </Text>

        <Pressable
          onPress={() => setPage(session ? "profile" : "auth")}
        >
          <Text style={{ color: LIGHT, fontSize: 23 }}>◉</Text>
        </Pressable>
      </View>

      {page === "home" && (
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <Text style={heading}>Смотри вместе.</Text>

          <Text style={[small, { marginTop: 8, marginBottom: 22 }]}>
            Ваше личное пространство для совместного просмотра.
          </Text>

          <View
            style={[
              card,
              {
                backgroundColor: "#21152F",
                borderColor: "#59368A",
                paddingVertical: 24
              }
            ]}
          >
            <Text style={{ color: LIGHT, fontWeight: "800", fontSize: 12 }}>
              МОТОДЯНА
            </Text>

            <Text
              style={{
                color: WHITE,
                fontSize: 23,
                fontWeight: "900",
                marginTop: 12
              }}
            >
              Ваш вечер начинается здесь
            </Text>

            <Text style={[small, { marginTop: 8 }]}>
              Создайте комнату и пригласите близких по коду.
            </Text>

            <Button
              title="+ Создать комнату"
              onPress={() => setPage("create")}
            />
          </View>

          <View style={card}>
            <Text style={{ color: WHITE, fontSize: 18, fontWeight: "800" }}>
              Войти по приглашению
            </Text>

            <Field
              label="Код комнаты"
              value={joinCode}
              onChangeText={setJoinCode}
              autoCapitalize="characters"
              placeholder="MDXXXXX"
            />

            <Button
              title={busy ? "Подожди..." : "Войти в комнату"}
              onPress={joinRoom}
              disabled={busy || !isBackendConfigured}
            />
          </View>

          <View style={card}>
            <Text style={{ color: WHITE, fontWeight: "800", fontSize: 17 }}>
              Совместный просмотр
            </Text>

            <Text style={[small, { marginTop: 8 }]}>
              Собирайтесь вместе, создавайте комнаты и общайтесь во время просмотра.
            </Text>
          </View>
        </ScrollView>
      )}

      {page === "auth" && (
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <Text style={heading}>Твой аккаунт</Text>

          <Text style={[small, { marginTop: 8, marginBottom: 20 }]}>
            Войди или зарегистрируйся, чтобы создавать комнаты.
          </Text>

          <View style={card}>
            <Field
              label="Электронная почта"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              placeholder="name@example.com"
            />

            <Field
              label="Пароль"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder="Пароль"
            />

            <Button
              title={busy ? "Подожди..." : "Войти"}
              onPress={() => signUpOrIn("signin")}
              disabled={busy || !isBackendConfigured}
            />

            <Button
              title="Создать аккаунт"
              secondary
              onPress={() => signUpOrIn("signup")}
              disabled={busy || !isBackendConfigured}
            />

            <Button
              title="Назад"
              secondary
              onPress={() => setPage("home")}
            />
          </View>
        </ScrollView>
      )}

      {page === "create" && (
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <Text style={heading}>Новая комната</Text>

          <View style={[card, { marginTop: 20 }]}>
            <Field
              label="Название комнаты"
              value={roomName}
              onChangeText={setRoomName}
              placeholder="Киновечер"
            />

            <Button
              title={busy ? "Создаём..." : "Создать комнату"}
              onPress={createRoom}
              disabled={busy || !isBackendConfigured}
            />

            <Button
              title="Назад"
              secondary
              onPress={() => setPage("home")}
            />
          </View>
        </ScrollView>
      )}

      {page === "room" && (
        <KeyboardAvoidingView
          style={{ flex: 1, padding: 18 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Text style={heading}>{room?.name || "Комната"}</Text>

          <Text style={[small, { marginVertical: 10 }]}>
            Код приглашения: {room?.code || "—"}
          </Text>

          <View
            style={{
              height: 190,
              backgroundColor: "#21152F",
              borderRadius: 20,
              borderWidth: 1,
              borderColor: "#59368A",
              justifyContent: "center",
              alignItems: "center",
              marginBottom: 18
            }}
          >
            <Text style={{ color: LIGHT, fontSize: 48 }}>▶</Text>
            <Text style={{ color: WHITE, marginTop: 10, fontWeight: "800" }}>
              Смотрите вместе
            </Text>
          </View>

          <Text
            style={{
              color: WHITE,
              fontSize: 18,
              fontWeight: "900",
              marginBottom: 10
            }}
          >
            Чат комнаты
          </Text>

          <ScrollView
            style={{
              flex: 1,
              backgroundColor: PANEL,
              borderRadius: 15,
              padding: 12
            }}
          >
            {messages.map(m => (
              <View
                key={m.id}
                style={{
                  paddingVertical: 8,
                  borderBottomWidth: 1,
                  borderBottomColor: "#30243F"
                }}
              >
                <Text style={{ color: LIGHT, fontSize: 11 }}>
                  {m.user_id === session?.user?.id ? "Ты" : "Участник"}
                </Text>

                <Text style={{ color: WHITE, marginTop: 3 }}>
                  {m.body}
                </Text>
              </View>
            ))}

            {!messages.length && (
              <Text style={small}>Пока сообщений нет. Начни общение!</Text>
            )}
          </ScrollView>

          <View style={{ flexDirection: "row", marginTop: 10 }}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Написать сообщение..."
              placeholderTextColor="#756B86"
              style={{
                flex: 1,
                color: WHITE,
                backgroundColor: "#211A30",
                padding: 13,
                borderRadius: 12
              }}
            />

            <Pressable
              onPress={sendMessage}
              style={{
                backgroundColor: PURPLE,
                padding: 14,
                borderRadius: 12,
                marginLeft: 8
              }}
            >
              <Text style={{ color: WHITE, fontWeight: "800" }}>➤</Text>
            </Pressable>
          </View>

          <Button
            title="Выйти из комнаты"
            secondary
            onPress={() => {
              setRoom(null);
              setMessages([]);
              setPage("home");
            }}
          />
        </KeyboardAvoidingView>
      )}

      {page === "profile" && (
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <Text style={heading}>Профиль</Text>

          <View style={[card, { alignItems: "center", marginTop: 18 }]}>
            <Text style={{ fontSize: 52, color: LIGHT }}>◉</Text>

            <Text
              style={{
                color: WHITE,
                fontSize: 17,
                fontWeight: "800",
                marginTop: 8
              }}
            >
              {session?.user?.email || "Гость МОТОДЯНА"}
            </Text>

            <Text style={[small, { marginTop: 5 }]}>
              Аккаунт для приватных комнат.
            </Text>

            {session && (
              <Button
                title="Выйти из аккаунта"
                secondary
                onPress={logout}
              />
            )}
          </View>

          <Button
            title="На главную"
            secondary
            onPress={() => setPage("home")}
          />
        </ScrollView>
      )}

      <View
        style={{
          flexDirection: "row",
          borderTopWidth: 1,
          borderTopColor: "#282033",
          paddingVertical: 12,
          justifyContent: "space-around"
        }}
      >
        {[
          ["home", "⌂", "Главная"],
          ["create", "+", "Комната"],
          ["profile", "◉", "Профиль"]
        ].map(([p, ic, txt]) => (
          <Pressable
            key={p}
            onPress={() => setPage(p)}
            style={{ alignItems: "center", minWidth: 70 }}
          >
            <Text
              style={{
                fontSize: 20,
                color: page === p ? LIGHT : MUTED
              }}
            >
              {ic}
            </Text>

            <Text
              style={{
                fontSize: 11,
                color: page === p ? LIGHT : MUTED,
                marginTop: 3
              }}
            >
              {txt}
            </Text>
          </Pressable>
        ))}
      </View>
    </SafeAreaView>
  );
}
