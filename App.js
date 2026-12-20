import React, { useEffect, useState } from "react";
import { SafeAreaView, View, Text, Pressable, TextInput, ScrollView, StatusBar, Alert, ActivityIndicator } from "react-native";
import { supabase, isBackendConfigured } from "./lib/supabase";

const BG="#0B0912", PANEL="#171322", PURPLE="#8B5CF6", MUTED="#AAA2BC", WHITE="#F7F4FF";
const styles = {
  title:{color:WHITE,fontSize:27,fontWeight:"800",letterSpacing:1},
  small:{color:MUTED,fontSize:13,lineHeight:19},
  card:{backgroundColor:PANEL,borderRadius:20,padding:17,marginBottom:13,borderWidth:1,borderColor:"#2A2239"}
};
function Button({title,onPress,secondary=false,disabled=false}) {
  return <Pressable disabled={disabled} onPress={onPress} style={{backgroundColor:disabled?"#393344":secondary?"#292238":PURPLE,padding:15,borderRadius:15,alignItems:"center",marginTop:10,opacity:disabled?.6:1}}>
    <Text style={{color:WHITE,fontWeight:"700",fontSize:15}}>{title}</Text>
  </Pressable>;
}
function Label({children}) { return <Text style={{color:MUTED,fontSize:13,marginBottom:7}}>{children}</Text>; }

export default function App() {
  const [page,setPage]=useState("home");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [session,setSession]=useState(null);
  const [roomName,setRoomName]=useState("Киновечер");
  const [joinCode,setJoinCode]=useState("");
  const [room,setRoom]=useState(null);
  const [messages,setMessages]=useState([]);
  const [draft,setDraft]=useState("");
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    if(!supabase) return;
    supabase.auth.getSession().then(({data})=>setSession(data.session));
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,s)=>setSession(s));
    return ()=>subscription.unsubscribe();
  },[]);

  useEffect(()=>{
    if(!supabase || !room?.id || !session?.user?.id) return;
    let active=true;
    supabase.from("messages").select("id,body,user_id,created_at").eq("room_id",room.id).order("created_at",{ascending:true})
      .then(({data,error})=>{if(active && !error) setMessages(data||[]);});
    const channel=supabase.channel("room-chat-"+room.id)
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"messages",filter:`room_id=eq.${room.id}`},payload=>{
        setMessages(old=>old.some(m=>m.id===payload.new.id)?old:[...old,payload.new]);
      }).subscribe();
    return ()=>{active=false;supabase.removeChannel(channel);};
  },[room?.id,session?.user?.id]);

  async function signUpOrIn(mode) {
    if(!supabase) return Alert.alert("Нужна настройка сервера","Сначала подключим проект Supabase по инструкции в README.");
    if(!email.trim() || !password) return Alert.alert("Заполни поля","Нужны email и пароль.");
    setBusy(true);
    const result=mode==="signup"
      ? await supabase.auth.signUp({email:email.trim(),password})
      : await supabase.auth.signInWithPassword({email:email.trim(),password});
    setBusy(false);
    if(result.error) Alert.alert("Не получилось",result.error.message);
    else if(mode==="signup" && !result.data.session) Alert.alert("Проверь почту","Подтверди адрес электронной почты, затем войди.");
    else setPage("home");
  }

  async function createRoom() {
    if(!session) return setPage("auth");
    setBusy(true);
    const code="MD"+Math.random().toString(36).slice(2,7).toUpperCase();
    const {data,error}=await supabase.from("rooms").insert({name:roomName.trim()||"Киновечер",code,owner_id:session.user.id}).select().single();
    if(error){setBusy(false);return Alert.alert("Ошибка создания",error.message);}
    const join=await supabase.from("room_members").insert({room_id:data.id,user_id:session.user.id});
    setBusy(false);
    if(join.error) return Alert.alert("Ошибка доступа",join.error.message);
    setRoom(data);setMessages([]);setPage("room");
  }

  async function joinRoom() {
    if(!session) return setPage("auth");
    if(!joinCode.trim()) return Alert.alert("Введи код","Нужен код приглашения.");
    setBusy(true);
    const {data,error}=await supabase.rpc("join_room_by_code",{p_code:joinCode.trim().toUpperCase()});
    setBusy(false);
    if(error || !data || !data.length) return Alert.alert("Не удалось войти",error?.message || "Проверь код приглашения.");
    setRoom(data[0]);setPage("room");
  }

  async function sendMessage() {
    const body=draft.trim();
    if(!body || !room || !session) return;
    setDraft("");
    const {error}=await supabase.from("messages").insert({room_id:room.id,user_id:session.user.id,body});
    if(error){setDraft(body);Alert.alert("Сообщение не отправлено",error.message);}
  }

  const nav=(p)=>setPage(p);
  return <SafeAreaView style={{flex:1,backgroundColor:BG}}>
    <StatusBar barStyle="light-content"/>
    <View style={{paddingHorizontal:20,paddingTop:14,paddingBottom:8,flexDirection:"row",justifyContent:"space-between",alignItems:"center"}}>
      <Text style={{color:WHITE,fontSize:20,fontWeight:"900",letterSpacing:2}}>МОТО<Text style={{color:PURPLE}}>ДЯНА</Text></Text>
      <Pressable onPress={()=>nav(session?"profile":"auth")}><Text style={{color:WHITE,fontSize:22}}>◉</Text></Pressable>
    </View>

    {!isBackendConfigured && <View style={{marginHorizontal:20,backgroundColor:"#38251B",borderRadius:12,padding:10,marginBottom:6}}>
      <Text style={{color:"#FFD4A8",fontSize:12}}>Демо-режим: для реальных комнат и чата подключи Supabase по README.</Text>
    </View>}

    {page==="home" && <ScrollView contentContainerStyle={{padding:20,paddingTop:12}}>
      <Text style={styles.title}>Смотри вместе.</Text>
      <Text style={[styles.small,{marginTop:7,marginBottom:20}]}>Приватные комнаты для твоей компании.</Text>
      <View style={[styles.card,{backgroundColor:"#211735",borderColor:"#49316C"}]}>
        <Text style={{color:"#C9B5FF",fontWeight:"700",marginBottom:8}}>ТВОЙ КИНОВЕЧЕР НАЧИНАЕТСЯ ЗДЕСЬ</Text>
        <Text style={{color:WHITE,fontSize:21,fontWeight:"800"}}>Создай приватную комнату</Text>
        <Text style={[styles.small,{marginTop:6}]}>Поделись кодом только с теми, кого пригласишь.</Text>
        <Button title="+ Создать комнату" onPress={()=>nav("create")}/>
      </View>
      <View style={styles.card}>
        <Text style={{color:WHITE,fontSize:17,fontWeight:"800"}}>Войти по приглашению</Text>
        <TextInput value={joinCode} onChangeText={setJoinCode} autoCapitalize="characters" placeholder="КОД КОМНАТЫ" placeholderTextColor="#756D85" style={{color:WHITE,backgroundColor:"#0F0C18",padding:14,borderRadius:12,marginTop:12,borderWidth:1,borderColor:"#3A2D50"}}/>
        <Button title="Войти в комнату" onPress={joinRoom} disabled={busy || !isBackendConfigured}/>
      </View>
      <View style={styles.card}>
        <Text style={{color:WHITE,fontSize:16,fontWeight:"700"}}>🎬 Фильмы и YouTube</Text>
        <Text style={[styles.small,{marginTop:5}]}>Подключение источников видео — следующий этап.</Text>
      </View>
    </ScrollView>}

    {page==="auth" && <ScrollView contentContainerStyle={{padding:20}}>
      <Text style={styles.title}>Твой аккаунт</Text>
      <Text style={[styles.small,{marginTop:7,marginBottom:18}]}>Войди или создай аккаунт, чтобы пользоваться приватными комнатами.</Text>
      <View style={styles.card}>
        <Label>Электронная почта</Label>
        <TextInput value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" placeholder="name@example.com" placeholderTextColor="#756D85" style={{color:WHITE,backgroundColor:"#0F0C18",padding:14,borderRadius:12,marginBottom:13}}/>
        <Label>Пароль</Label>
        <TextInput value={password} onChangeText={setPassword} secureTextEntry placeholder="Не менее 6 символов" placeholderTextColor="#756D85" style={{color:WHITE,backgroundColor:"#0F0C18",padding:14,borderRadius:12}}/>
        <Button title={busy?"Подожди…":"Войти"} onPress={()=>signUpOrIn("signin")} disabled={busy || !isBackendConfigured}/>
        <Button title="Создать аккаунт" secondary onPress={()=>signUpOrIn("signup")} disabled={busy || !isBackendConfigured}/>
        <Button title="Назад" secondary onPress={()=>nav("home")}/>
      </View>
    </ScrollView>}

    {page==="create" && <ScrollView contentContainerStyle={{padding:20}}>
      <Text style={styles.title}>Новая комната</Text>
      <View style={[styles.card,{marginTop:18}]}>
        <Label>Название комнаты</Label>
        <TextInput value={roomName} onChangeText={setRoomName} placeholder="Киновечер" placeholderTextColor="#756D85" style={{color:WHITE,backgroundColor:"#0F0C18",padding:14,borderRadius:12}}/>
        <Button title={busy?"Создаём…":"Создать приватную комнату"} onPress={createRoom} disabled={busy || !isBackendConfigured}/>
        <Button title="Назад" secondary onPress={()=>nav("home")}/>
      </View>
      {!session && <Text style={styles.small}>Для создания комнаты сначала потребуется аккаунт.</Text>}
    </ScrollView>}

    {page==="room" && <View style={{flex:1,padding:20}}>
      <Text style={styles.title}>{room?.name||"Комната"}</Text>
      <Text style={[styles.small,{marginTop:5,marginBottom:14}]}>Приватная комната • код {room?.code}</Text>
      <View style={{height:190,backgroundColor:"#211A30",borderRadius:20,borderWidth:1,borderColor:"#4B3470",alignItems:"center",justifyContent:"center",marginBottom:13}}>
        <Text style={{fontSize:42,color:"#C9B5FF"}}>▶</Text>
        <Text style={{color:WHITE,fontWeight:"700",marginTop:8}}>Видеоплеер подключим следующим</Text>
      </View>
      <Text style={{color:WHITE,fontSize:17,fontWeight:"800",marginBottom:8}}>Чат комнаты</Text>
      <ScrollView style={{flex:1,backgroundColor:PANEL,borderRadius:15,padding:12}}>
        {messages.map(m=><View key={m.id} style={{paddingVertical:7,borderBottomWidth:1,borderBottomColor:"#2A2239"}}>
          <Text style={{color:"#C9B5FF",fontSize:10}}>{m.user_id===session?.user?.id?"Ты":"Участник"}</Text>
          <Text style={{color:WHITE,fontSize:14,marginTop:2}}>{m.body}</Text>
        </View>)}
        {!messages.length && <Text style={styles.small}>Пока сообщений нет. Начни общение!</Text>}
      </ScrollView>
      <View style={{flexDirection:"row",alignItems:"center",marginTop:10}}>
        <TextInput value={draft} onChangeText={setDraft} placeholder="Написать сообщение…" placeholderTextColor="#756D85" style={{flex:1,color:WHITE,backgroundColor:"#211A30",padding:13,borderRadius:12}}/>
        <Pressable onPress={sendMessage} style={{backgroundColor:PURPLE,padding:14,borderRadius:12,marginLeft:8}}><Text style={{color:WHITE,fontWeight:"800"}}>➤</Text></Pressable>
      </View>
      <Button title="Выйти из комнаты" secondary onPress={()=>{setRoom(null);setMessages([]);nav("home");}}/>
    </View>}

    {page==="profile" && <ScrollView contentContainerStyle={{padding:20}}>
      <Text style={styles.title}>Профиль</Text>
      <View style={[styles.card,{alignItems:"center",marginTop:18}]}>
        <Text style={{fontSize:52,color:"#C9B5FF"}}>◉</Text>
        <Text style={{color:WHITE,fontSize:17,fontWeight:"800",marginTop:8}}>{session?.user?.email||"Гость МОТОДЯНА"}</Text>
        <Text style={[styles.small,{marginTop:5}]}>Аккаунт для приватных комнат.</Text>
        {session && <Button title="Выйти из аккаунта" secondary onPress={async()=>{await supabase.auth.signOut();setRoom(null);nav("home");}}/>}
      </View>
      <Button title="На главную" secondary onPress={()=>nav("home")}/>
    </ScrollView>}

    <View style={{flexDirection:"row",borderTopWidth:1,borderTopColor:"#282033",paddingVertical:12,justifyContent:"space-around"}}>
      {[["home","⌂","Главная"],["create","+","Комната"],["profile","◉","Профиль"]].map(([p,ic,txt])=><Pressable key={p} onPress={()=>nav(p)} style={{alignItems:"center",minWidth:70}}>
        <Text style={{fontSize:20,color:page===p?"#B99AFF":MUTED}}>{ic}</Text>
        <Text style={{fontSize:11,color:page===p?"#B99AFF":MUTED,marginTop:3}}>{txt}</Text>
      </Pressable>)}
    </View>
  </SafeAreaView>;
}