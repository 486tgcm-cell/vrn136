/* ============================================================
   Рядом 36 — сервер (без внешних зависимостей)
   Запуск:  node server.js   →   http://localhost:3000
   Хранение: файл data.json рядом со скриптом.
   ============================================================ */
"use strict";
var http = require("http");
var fs   = require("fs");
var path = require("path");
var crypto = require("crypto");

var PORT = process.env.PORT || 3000;
var ROOT = __dirname;
var DATA_FILE = path.join(ROOT, "data.json");
var INDEX_FILE = path.join(ROOT, "index.html");

/* ---------- демо-аккаунт (кнопка «Войти в демо») ---------- */
var DEMO_LOGIN = "demo", DEMO_PASSWORD = "demo";
var DEMO_USER = { id:"s1", name:"Алексей Петров", initials:"АП", color:"av-indigo",
  rating:4.8, reviews:34, since:"2021", type:"Частное лицо", verified:true,
  phone:"+7 (920) 415-32-08",
  reviewsList:[
    {author:"Дмитрий",rating:5,day:4,text:"Всё чётко, товар как на фото. Рекомендую продавца!"},
    {author:"Ольга",rating:5,day:12,text:"Приятно пообщались, помог донести покупку до машины."},
    {author:"Сергей",rating:4,day:30,text:"Немного задержался на встречу, но в остальном норм."}
  ]};

/* ---------- хранилище ---------- */
var db = { initialized:false, ads:[], conversations:[], favoritesByUser:{}, plansByUser:{}, balancesByUser:{}, newId:1000, users:[], tokens:{} };
function load(){
  try{
    if(fs.existsSync(DATA_FILE)){
      var d = JSON.parse(fs.readFileSync(DATA_FILE,"utf8"));
      db = Object.assign(db, d);
      db.tokens = db.tokens || {};
      db.users = db.users || [];
    }
  }catch(e){ console.error("Не удалось прочитать data.json:", e.message); }
}
var saveTimer=null;
function save(){
  clearTimeout(saveTimer);
  saveTimer=setTimeout(function(){
    try{
      var tmp=DATA_FILE+".tmp";
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DATA_FILE); // атомарно: либо старый файл, либо новый, без «половинок»
    }
    catch(e){ console.error("Ошибка записи data.json:", e.message); }
  }, 80);
}

/* ---------- пароли / токены ---------- */
function hashPw(pw, salt){ salt = salt || crypto.randomBytes(16).toString("hex"); var h = crypto.scryptSync(String(pw), salt, 32).toString("hex"); return { salt:salt, hash:h }; }
function verifyPw(pw, salt, hash){ try{ var h = crypto.scryptSync(String(pw), salt, 32).toString("hex"); return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash)); }catch(e){ return false; } }
function newToken(){ return crypto.randomBytes(24).toString("hex"); }
function userIdForToken(tok){ if(!tok) return null; return db.tokens[tok] || null; }

/* ---------- публичный профиль (без логина и пароля) ---------- */
function publicUser(u){
  if(!u) return null;
  return { id:u.id, name:u.name, initials:u.initials, color:u.color, rating:u.rating, reviews:u.reviews,
           since:u.since, type:u.type, verified:!!u.verified, isShop:!!u.isShop, phone:u.phone||"", reviewsList:u.reviewsList||[], shopSlogan:u.shopSlogan||"", logo:u.logo||null };
}
function publicUsers(){
  var list = db.users.map(publicUser);
  list.push(DEMO_USER); // демо-продавец доступен как профиль s1
  return list;
}
function userById(id){ if(id==="s1") return DEMO_USER; return db.users.find(function(u){return u.id===id;}) || null; }

/* ---------- helpers ---------- */
function sendJSON(res, code, obj){
  var body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type":"application/json; charset=utf-8",
    "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"Content-Type, X-Auth-Token",
    "Access-Control-Allow-Methods":"GET, POST, PUT, DELETE, OPTIONS" });
  res.end(body);
}
function readBody(req, cb){
  var data=""; req.on("data",function(c){ data+=c; if(data.length>20*1024*1024){ req.destroy(); } });
  req.on("end",function(){ if(!data) return cb(null,{}); try{ cb(null, JSON.parse(data)); }catch(e){ cb(e); } });
}
function contentType(p){
  var ext=path.extname(p).toLowerCase();
  return { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8",
    ".css":"text/css; charset=utf-8", ".json":"application/json; charset=utf-8",
    ".txt":"text/plain; charset=utf-8", ".xml":"application/xml; charset=utf-8",
    ".png":"image/png", ".jpg":"image/jpeg", ".svg":"image/svg+xml", ".ico":"image/x-icon" }[ext] || "application/octet-stream";
}

/* ---------- API ---------- */
function handleApi(req, res, pathname){
  if(req.method==="OPTIONS"){ return sendJSON(res,200,{ok:true}); }
  var token = req.headers["x-auth-token"] || "";

  // GET /api/snapshot — публичные данные (без паролей)
  if(pathname==="/api/snapshot" && req.method==="GET"){
    if(!db.initialized) return sendJSON(res,200,{ empty:true, users:publicUsers() });
    return sendJSON(res,200,{
      ads:db.ads, conversations:db.conversations, favoritesByUser:db.favoritesByUser,
      plansByUser:db.plansByUser, balancesByUser:db.balancesByUser, newId:db.newId, users:publicUsers()
    });
  }

  // PUT /api/snapshot — сохранить общие данные (нужен токен)
  if(pathname==="/api/snapshot" && req.method==="PUT"){
    var uid = userIdForToken(token);
    if(!uid) return sendJSON(res,401,{error:"Нужен вход"});
    return readBody(req,function(err,b){
      if(err) return sendJSON(res,400,{error:"Некорректные данные"});
      if(Array.isArray(b.ads)) db.ads=b.ads;
      if(Array.isArray(b.conversations)) db.conversations=b.conversations;
      if(b.favoritesByUser && typeof b.favoritesByUser==="object") db.favoritesByUser=b.favoritesByUser;
      if(b.plansByUser && typeof b.plansByUser==="object") db.plansByUser=b.plansByUser;
      if(b.balancesByUser && typeof b.balancesByUser==="object") db.balancesByUser=b.balancesByUser;
      if(typeof b.newId==="number") db.newId=b.newId;
      db.initialized=true; save();
      sendJSON(res,200,{ok:true});
    });
  }

  // POST /api/register
  if(pathname==="/api/register" && req.method==="POST"){
    return readBody(req,function(err,b){
      if(err) return sendJSON(res,400,{error:"Некорректные данные"});
      var login=(b.login||"").trim(), pass=(b.password||"").trim(), name=(b.name||"").trim();
      if(!login||!pass) return sendJSON(res,400,{error:"Заполните контакт и пароль"});
      if(login===DEMO_LOGIN) return sendJSON(res,409,{error:"Этот контакт занят"});
      if(db.users.some(function(u){return u.login===login;})) return sendJSON(res,409,{error:"Этот контакт уже зарегистрирован"});
      var pw=hashPw(pass);
      var colors=["av-indigo","av-rose","av-emerald","av-sky","av-violet","av-orange"];
      var u={ id:"u"+Date.now()+crypto.randomBytes(2).toString("hex"), login:login, salt:pw.salt, hash:pw.hash,
        name:name||"Пользователь", initials:initials(name), color:colors[db.users.length%colors.length],
        rating:0, reviews:0, since:String(new Date().getFullYear()), type:"Частное лицо", verified:false,
        phone:(b.method==="phone"?login:""), reviewsList:[] };
      db.users.push(u);
      var tok=newToken(); db.tokens[tok]=u.id; save();
      return sendJSON(res,200,{ token:tok, user:publicUser(u) });
    });
  }

  // POST /api/login
  if(pathname==="/api/login" && req.method==="POST"){
    return readBody(req,function(err,b){
      if(err) return sendJSON(res,400,{error:"Некорректные данные"});
      var login=(b.login||"").trim(), pass=(b.password||"").trim();
      if(login===DEMO_LOGIN && pass===DEMO_PASSWORD){
        var dtok=newToken(); db.tokens[dtok]="s1"; save();
        return sendJSON(res,200,{ token:dtok, user:DEMO_USER });
      }
      var u=db.users.find(function(x){return x.login===login;});
      if(!u || !verifyPw(pass,u.salt,u.hash)) return sendJSON(res,401,{error:"Неверный логин или пароль"});
      var tok=newToken(); db.tokens[tok]=u.id; save();
      return sendJSON(res,200,{ token:tok, user:publicUser(u) });
    });
  }

  // GET /api/me
  if(pathname==="/api/me" && req.method==="GET"){
    var id=userIdForToken(token);
    if(!id) return sendJSON(res,401,{error:"Нет сессии"});
    return sendJSON(res,200,{ user:publicUser(userById(id)) });
  }

  // POST /api/logout
  if(pathname==="/api/logout" && req.method==="POST"){
    if(token && db.tokens[token]){ delete db.tokens[token]; save(); }
    return sendJSON(res,200,{ok:true});
  }

  // POST /api/profile — обновить имя/телефон
  if(pathname==="/api/profile" && req.method==="POST"){
    var pid=userIdForToken(token);
    if(!pid) return sendJSON(res,401,{error:"Нужен вход"});
    return readBody(req,function(err,b){
      if(err) return sendJSON(res,400,{error:"Некорректные данные"});
      var u=db.users.find(function(x){return x.id===pid;});
      if(u){ if(b.name!=null){ u.name=String(b.name); u.initials=initials(u.name); } if(b.phone!=null) u.phone=String(b.phone); if(b.shopSlogan!=null) u.shopSlogan=String(b.shopSlogan); if(b.logo!==undefined) u.logo=b.logo; save(); return sendJSON(res,200,{user:publicUser(u)}); }
      return sendJSON(res,200,{user:DEMO_USER}); // демо-профиль не меняем
    });
  }

  return sendJSON(res,404,{error:"Неизвестный метод API"});
}
function initials(name){ var p=String(name||"").trim().split(/\s+/); return (((p[0]||"")[0]||"")+((p[1]||"")[0]||"")).toUpperCase()||"П"; }

/* ---------- статика + SPA ---------- */
function serveStatic(req,res,pathname){
  var rel = pathname==="/" ? "index.html" : pathname.replace(/^\/+/,"");
  var file = path.join(ROOT, rel);
  if(file.indexOf(ROOT)!==0){ res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file, function(err, buf){
    if(err){
      // SPA: на неизвестные пути отдаём index.html
      fs.readFile(INDEX_FILE, function(e2, idx){
        if(e2){ res.writeHead(404); return res.end("index.html не найден рядом с server.js"); }
        res.writeHead(200,{ "Content-Type":"text/html; charset=utf-8" }); res.end(idx);
      });
      return;
    }
    res.writeHead(200,{ "Content-Type":contentType(file) }); res.end(buf);
  });
}

/* ---------- запуск ---------- */
load();
var server = http.createServer(function(req,res){
  var pathname = decodeURIComponent((req.url||"/").split("?")[0]);
  if(pathname.indexOf("/api/")===0){ return handleApi(req,res,pathname); }
  serveStatic(req,res,pathname);
});
function lanIP(){
  try{
    var os=require("os"), ifs=os.networkInterfaces(), ip="";
    Object.keys(ifs).forEach(function(name){
      ifs[name].forEach(function(i){ if(i.family==="IPv4" && !i.internal && !ip) ip=i.address; });
    });
    return ip||"127.0.0.1";
  }catch(e){ return "127.0.0.1"; }
}
server.listen(PORT, "0.0.0.0", function(){
  var ip=lanIP();
  console.log("");
  console.log("  ✅ Торг36 запущен и работает");
  console.log("");
  console.log("  На этом компьютере:   http://localhost:"+PORT);
  console.log("  В домашней сети:      http://"+ip+":"+PORT+"   (с телефона по Wi-Fi)");
  console.log("  Для интернета:        пробросьте порт "+PORT+" на роутере (см. README)");
  console.log("");
  console.log("  Данные:               "+DATA_FILE);
  console.log("  Демо-вход:            логин «"+DEMO_LOGIN+"», пароль «"+DEMO_PASSWORD+"»");
  console.log("  Остановить:           Ctrl+C");
  console.log("");
});
server.on("error", function(e){
  if(e && e.code==="EADDRINUSE"){ console.error("  ❌ Порт "+PORT+" занят. Запустите с другим портом: PORT=8080 node server.js"); }
  else { console.error("  Ошибка сервера:", e && e.message); }
});
// Сервер не должен падать из-за одного плохого запроса
process.on("uncaughtException", function(e){ console.error("  ⚠ uncaughtException:", e && e.message); });
process.on("unhandledRejection", function(e){ console.error("  ⚠ unhandledRejection:", e && (e.message||e)); });
