
import React, { useEffect, useRef, useState } from "react";
import {
  SafeAreaView, View, Text, Pressable, TextInput,
  ScrollView, StatusBar, Alert, KeyboardAvoidingView,
  Platform
} from "react-native";
import { WebView } from "react-native-webview";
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
        padding: 15,
        borderRadius: 14,
        alignItems: "center",
        marginTop: 10,
        opacity: disabled ? 0.5 : 1
      }}
    >
      <Text style={{ color: WHITE, fontWeight: "800" }}>{title}</Text>
    </Pressable>
  );
}

function Field({ label, ...props }) {
  return (
    <View style={{ marginBottom: 14 }}>
      {label ? (
        <Text style={{ color: MUTED, marginBottom: 7 }}>{label}</Text>
      ) : null}
      <TextInput
        {...props}
        placeholderTextColor="#756B86"
        style={{
          backgroundColor: "#0D0A15",
          borderWidth: 1,
          borderColor: "#352747",
          borderRadius: 12,
          padding: 14,
          color: WHITE,
          fontSize: 15
        }}
      />
    </View>
  );
}

function makePlayerHtml(url, type) {
  const safeUrl = (url || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;");

  if (!url) {
    return `
      <html><body style="background:#0B0813;color:#C7A5FF;
      display:flex;align-items:center;justify-content:center;
      height:100vh;font-family:Arial">
      <h3>Добавьте ссылку на видео</h3></body></html>`;
  }

  if (type === "youtube") {
    let id = "";
    try {
      const parsed = new URL(url);
      if (parsed.hostname.includes("youtu.be")) {
        id = parsed.pathname.slice(1);
      } else {
        id = parsed.searchParams.get("v") || "";
        if (!id && parsed.pathname.includes("/embed/")) {
          id = parsed.pathname.split("/embed/")[1].split("/")[0];
        }
      }
    } catch (_) {}

    if (!id) {
      return `<html><body style="background:#0B0813;color:white">
      <h3>Проверьте ссылку YouTube</h3></body></html>`;
    }

    return `
      <!DOCTYPE html><html><head>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <style>
      html,body{margin:0;background:#000;width:100%;height:100%;overflow:hidden}
      iframe{width:100%;height:100%;border:0}
      </style></head><body>
      <div id="player"></div>
      <script>
      var tag=document.createElement('script');
      tag.src="https://www.youtube.com/iframe_api";
      document.head.appendChild(tag);
      var player;
      function send(data){
        if(window.ReactNativeWebView){
          window.ReactNativeWebView.postMessage(JSON.stringify(data));
        }
      }
      function onYouTubeIframeAPIReady(){
        player=new YT.Player('player',{
          videoId:${JSON.stringify(id)},
          playerVars:{playsinline:1,controls:1},
          events:{
            onReady:function(){send({event:"ready"});},
            onStateChange:function(e){
              send({
                event:"state",
                playing:e.data===1,
                position:player.getCurrentTime()
              });
            }
          }
        });
      }
      window.syncVideo=function(data){
        if(!player || !player.seekTo)return;
        if(Math.abs(player.getCurrentTime()-data.position)>2){
          player.seekTo(data.position,true);
        }
        if(data.playing) player.playVideo();
        else player.pauseVideo();
      };
      setInterval(function(){
        if(player && player.getCurrentTime){
          send({event:"time",position:player.getCurrentTime()});
        }
      },5000);
      </script></body></html>`;
  }

  return `
    <!DOCTYPE html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>
    html,body{margin:0;background:#000;width:100%;height:100%}
    video{width:100%;height:100%;object-fit:contain}
    </style></head><body>
    <video id="v" src="${safeUrl}" controls playsinline></video>
    <script>
    var v=document.getElementById('v');
    function send(data){
      if(window.ReactNativeWebView){
        window.ReactNativeWebView.postMessage(JSON.stringify(data));
      }
    }
    v.addEventListener('play',()=>send({event:"state",playing:true,position:v.currentTime}));
    v.addEventListener('pause',()=>send({event:"state",playing:false,position:v.currentTime}));
    v.addEventListener('seeked',()=>send({event:"state",playing:!v.paused,position:v.currentTime}));
    v.addEventListener('timeupdate',()=>{
      if(Math.floor(v.currentTime)%5===0){
        send({event:"time",position:v.currentTime});
      }
    });
    window.syncVideo=function(data){
      if(Math.abs(v.currentTime-data.position)>2){
        v.currentTime=data.position;
      }
      if(data.playing && v.paused) v.play().catch(()=>{});
      if(!data.playing && !v.paused) v.pause();
    };
    </script></body></html>`;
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

  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaType, setMediaType] = useState("mp4");
  const [playback, setPlayback] = useState({
    media_url: "",
    media_type: "mp4",
    position_seconds: 0,
    is_playing: false
  });

  const webRef = useRef(null);
  const lastRemoteUpdate = useRef(0);

  useEffect(() => {
    if (!supabase) return;

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
    });

    const { data: { subscription } } =
      supabase.auth.onAuthStateChange((_event, currentSession) => {
        setSession(currentSession);
      });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!supabase || !room?.id || !session?.user?.id) return;

    let active = true;

    supabase.from("messages")
      .select("id,body,user_id,created_at")
      .eq("room_id", room.id)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (active && !error) setMessages(data || []);
      });

    const channel = supabase.channel("room-chat-" + room.id)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "messages",
        filter: `room_id=eq.${room.id}`
      }, payload => {
        setMessages(old =>
          old.some(m => m.id === payload.new.id)
            ? old : [...old, payload.new]
        );
      })
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [room?.id, session?.user?.id]);

  useEffect(() => {
    if (!supabase || !room?.id) return;

    let active = true;

    async function loadPlayback() {
      const { data, error } = await supabase
        .from("playback_state")
        .select("*")
        .eq("room_id", room.id)
        .maybeSingle();

      if (!active) return;

      if (error) {
        Alert.alert("Ошибка просмотра", error.message);
        return;
      }

      if (data) {
        setPlayback(data);
        setMediaUrl(data.media_url || "");
        setMediaType(data.media_type || "mp4");
        lastRemoteUpdate.current = Date.now();
      } else {
        const initial = {
          room_id: room.id,
          media_url: "",
          media_type: "mp4",
          position_seconds: 0,
          is_playing: false
        };

        const result = await supabase
          .from("playback_state")
          .insert(initial);

        if (result.error) {
          Alert.alert("Ошибка", result.error.message);
        }
      }
    }

    loadPlayback();

    const channel = supabase.channel("playback-" + room.id)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "playback_state",
        filter: `room_id=eq.${room.id}`
      }, payload => {
        if (payload.new) {
          lastRemoteUpdate.current = Date.now();
          setPlayback(payload.new);
          setMediaUrl(payload.new.media_url || "");
          setMediaType(payload.new.media_type || "mp4");
        }
      })
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [room?.id]);

  useEffect(() => {
    if (!playback.media_url) return;

    const command = {
      position: Number(playback.position_seconds || 0),
      playing: !!playback.is_playing
    };

    const js = `if(window.syncVideo){window.syncVideo(${JSON.stringify(command)});}true;`;

    const timer = setTimeout(() => {
      webRef.current?.injectJavaScript(js);
    }, 500);

    return () => clearTimeout(timer);
  }, [playback.position_seconds, playback.is_playing, playback.media_url]);

  async function savePlayback(patch) {
    if (!supabase || !room?.id) return;

    const next = { ...playback, ...patch };
    setPlayback(next);

    const { error } = await supabase
      .from("playback_state")
      .upsert({
        room_id: room.id,
        media_url: next.media_url || "",
        media_type: next.media_type || "mp4",
        position_seconds: Number(next.position_seconds || 0),
        is_playing: !!next.is_playing
      }, { onConflict: "room_id" });

    if (error) Alert.alert("Ошибка синхронизации", error.message);
  }

  async function handlePlayerMessage(event) {
    try {
      const data = JSON.parse(event.nativeEvent.data);

      if (data.event === "state") {
        await savePlayback({
          position_seconds: Number(data.position || 0),
          is_playing: !!data.playing
        });
      }

      if (data.event === "time") {
        if (Date.now() - lastRemoteUpdate.current < 2500) return;

        await savePlayback({
          position_seconds: Number(data.position || 0)
        });
      }
    } catch (_) {}
  }

  async function setVideo() {
    const url = mediaUrl.trim();

    if (!url) {
      Alert.alert("Ссылка", "Вставьте ссылку на видео.");
      return;
    }

    if (mediaType === "mp4" &&
        !/^https?:\/\//i.test(url)) {
      Alert.alert("Ссылка", "Нужна прямая ссылка на видео.");
      return;
    }

    if (mediaType === "youtube" &&
        !/(youtube\.com|youtu\.be)/i.test(url)) {
      Alert.alert("Ссылка", "Вставьте ссылку YouTube.");
      return;
    }

    await savePlayback({
      media_url: url,
      media_type: mediaType,
      position_seconds: 0,
      is_playing: false
    });
  }

  async function signUpOrIn(mode) {
    if (!supabase || !isBackendConfigured) {
      return Alert.alert("Ошибка", "Сервер недоступен.");
    }

    if (!email.trim() || !password) {
      return Alert.alert("Заполни поля", "Укажи почту и пароль.");
    }

    setBusy(true);
    try {
      const result = mode === "signup"
        ? await supabase.auth.signUp({
            email: email.trim(), password
          })
        : await supabase.auth.signInWithPassword({
            email: email.trim(), password
          });

      if (result.error) {
        Alert.alert("Не получилось", result.error.message);
      } else if (mode === "signup" && !result.data.session) {
        Alert.alert("Подтверждение почты", "Проверь почту.");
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

      const join = await supabase.from("room_members").insert({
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

    const { error } = await supabase.from("messages").insert({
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
    borderRadius: 19,
    padding: 17,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: "#30243F"
  };

  const heading = {
    color: WHITE,
    fontSize: 25,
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

      <View style={{
        paddingHorizontal: 20,
        paddingVertical: 15,
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        borderBottomWidth: 1,
        borderBottomColor: "#241B31"
      }}>
        <Text style={{ color: WHITE, fontSize: 22, fontWeight: "900" }}>
          МОТО<Text style={{ color: PURPLE }}>ДЯНА</Text>
        </Text>
        <Pressable onPress={() => setPage(session ? "profile" : "auth")}>
          <Text style={{ color: LIGHT, fontSize: 23 }}>◉</Text>
        </Pressable>
      </View>

      {page === "home" && (
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <Text style={heading}>Смотри вместе.</Text>
          <Text style={[small, { marginTop: 8, marginBottom: 22 }]}>
            Ваше личное пространство для совместного просмотра.
          </Text>

          <View style={[card, {
            backgroundColor: "#21152F",
            borderColor: "#59368A",
            paddingVertical: 24
          }]}>
            <Text style={{ color: LIGHT, fontWeight: "800" }}>МОТОДЯНА</Text>
            <Text style={{
              color: WHITE,
              fontSize: 23,
              fontWeight: "900",
              marginTop: 12
            }}>
              Ваш вечер начинается здесь
            </Text>
            <Text style={[small, { marginTop: 8 }]}>
              Создайте комнату и пригласите близких по коду.
            </Text>
            <Button title="+ Создать комнату" onPress={() => setPage("create")} />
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
        </ScrollView>
      )}

      {page === "auth" && (
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <Text style={heading}>Твой аккаунт</Text>
          <Text style={[small, { marginTop: 8, marginBottom: 20 }]}>
            Войди или зарегистрируйся.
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
            <Button title="Назад" secondary onPress={() => setPage("home")} />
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
            <Button title="Назад" secondary onPress={() => setPage("home")} />
          </View>
        </ScrollView>
      )}

      {page === "room" && (
        <KeyboardAvoidingView
          style={{ flex: 1, padding: 14 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Text style={heading}>{room?.name || "Комната"}</Text>
          <Text style={[small, { marginVertical: 8 }]}>
            Код приглашения: {room?.code || "—"}
          </Text>

          <View style={card}>
            <Text style={{ color: WHITE, fontWeight: "800", marginBottom: 12 }}>
              Совместный просмотр
            </Text>

            <View style={{ flexDirection: "row", marginBottom: 12 }}>
              <Pressable
                onPress={() => setMediaType("mp4")}
                style={{
                  flex: 1,
                  padding: 12,
                  backgroundColor: mediaType === "mp4" ? PURPLE : "#292039",
                  borderRadius: 10,
                  marginRight: 5,
                  alignItems: "center"
                }}>
                <Text style={{ color: WHITE, fontWeight: "700" }}>MP4</Text>
              </Pressable>
              <Pressable
                onPress={() => setMediaType("youtube")}
                style={{
                  flex: 1,
                  padding: 12,
                  backgroundColor: mediaType === "youtube" ? PURPLE : "#292039",
                  borderRadius: 10,
                  marginLeft: 5,
                  
