(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const cfg = window.JJ_CONFIG || {};
  const backend = String(cfg.BACKEND_URL || '').replace(/\/$/, '');
  let socket = null;
  let heartbeatTimer = null;
  let sessionClock = null;
  let sessionStartedAt = 0;
  let sessionLimitSeconds = 600;
  let toastTimer = null;
  let socketOpenTimer = null;
  const baseTabTitle = document.title || 'JJ Bedrock Bot Cloud';
  const pressed = new Set();
  const toggles = { sprint: false, sneak: false };

  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }
  function setService(ok, text) {
    $('servicePill').classList.toggle('online', !!ok);
    $('servicePill').classList.toggle('offline', !ok);
    $('serviceText').textContent = text;
  }
  function setSessionState(state, text) {
    const el = $('sessionState');
    el.classList.toggle('online', state === 'online');
    el.classList.toggle('offline', state === 'offline');
    el.innerHTML = '<span class="dot"></span> ' + escapeHtml(text);
  }
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  function send(data) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(data));
    return true;
  }
  function stopHeartbeat() {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  function clearInputs() {
    for (const control of ['forward','back','left','right','jump','sprint','sneak']) send({type:'control', control, enabled:false});
    pressed.clear();
    toggles.sprint = false;
    toggles.sneak = false;
    updateToggleButtons();
    resetStick();
  }
  function beginHeartbeat() {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => send({type:'heartbeat'}), 5000);
  }
  function showSession() {
    $('setupPanel').classList.add('hidden');
    $('sessionPanel').classList.remove('hidden');
  }
  function resetSessionClock() {
    clearInterval(sessionClock);
    sessionClock = null;
    sessionStartedAt = 0;
    sessionLimitSeconds = 600;
    $('timerLabel').textContent = '10:00 remaining';
    document.title = baseTabTitle;
  }
  function showSetup() {
    $('sessionPanel').classList.add('hidden');
    $('setupPanel').classList.remove('hidden');
    resetSessionClock();
    stopHeartbeat();
  }
  function updateToggleButtons() {
    for (const key of ['sprint','sneak']) {
      const button = $(key + 'Button');
      button.classList.toggle('active', toggles[key]);
      button.setAttribute('aria-pressed', String(toggles[key]));
    }
  }
  function control(name, enabled) {
    if (enabled) pressed.add(name); else pressed.delete(name);
    send({type:'control', control:name, enabled:!!enabled});
  }
  function holdButton(button, name) {
    const down = (event) => { event.preventDefault(); button.setPointerCapture?.(event.pointerId); control(name, true); };
    const up = (event) => { event.preventDefault(); control(name, false); };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('lostpointercapture', () => control(name, false));
    button.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  async function connect() {
    if (!backend || backend.includes('YOUR-BACKEND-HOST')) {
      toast('Set BACKEND_URL in config.js after deploying the backend.');
      return;
    }
    const host = $('host').value.trim().toLowerCase();
    const port = Number($('port').value);
    const version = $('version').value;
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) {
      toast('Enter a valid server address and port.'); return;
    }
    if (!$('permission').checked) { toast('Please confirm you have the server owner’s permission.'); return; }
    $('connectButton').disabled = true;
    $('connectButton').querySelector('span').textContent = 'Waking backend…';
    setService(false, 'Waking backend');
    let healthy = false;
    const wakeDeadline = Date.now() + 90_000;
    while (Date.now() < wakeDeadline) {
      try {
        const response = await fetch(backend + '/health', { cache: 'no-store' });
        if (response.ok) {
          const info = await response.json();
          if (info.ok === true) { healthy = true; break; }
        }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 4000));
    }
    if (!healthy) {
      $('connectButton').disabled = false;
      $('connectButton').querySelector('span').textContent = 'Launch bot session';
      setService(false, 'Backend unavailable');
      toast('The backend did not respond. Check its deployment and try again.');
      return;
    }
    setService(true, 'Backend online');
    $('connectButton').querySelector('span').textContent = 'Opening session…';
    const wsUrl = backend.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    try { socket = new WebSocket(wsUrl + '/ws'); }
    catch (error) {
      $('connectButton').disabled = false;
      $('connectButton').querySelector('span').textContent = 'Launch bot session';
      toast('Could not open the backend connection.'); return;
    }
    socket.addEventListener('open', () => {
      clearTimeout(socketOpenTimer);
      socketOpenTimer = null;
      showSession();
      $('botTitle').textContent = 'Waiting for Microsoft sign-in';
      $('serverLabel').textContent = host + ':' + port;
      setSessionState('', 'Starting');
      beginHeartbeat();
      send({type:'start', host, port, version, permission:true});
    });
    socket.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      handleMessage(message);
    });
    socketOpenTimer = setTimeout(() => {
      if (socket && socket.readyState !== WebSocket.OPEN) {
        toast('Backend connection timed out. Please try again.');
        socket.close();
      }
    }, 15000);
    socket.addEventListener('error', () => toast('Backend WebSocket error. Check backend URL and deployment.'));
    socket.addEventListener('close', () => {
      clearTimeout(socketOpenTimer);
      socketOpenTimer = null;
      stopHeartbeat(); clearInputs();
      const hadSession = !$('sessionPanel').classList.contains('hidden');
      if (hadSession) {
        $('authPanel').classList.add('hidden');
        setSessionState('offline', 'Session ended');
        toast('Bot connection closed.');
        setTimeout(() => showSetup(), 1100);
      }
      $('connectButton').disabled = false;
      $('connectButton').querySelector('span').textContent = 'Launch bot session';
      socket = null;
      resetSessionClock();
    });
  }
  function handleMessage(message) {
    if (message.type === 'auth') {
      const uri = String(message.verificationUri || 'https://microsoft.com/link');
      let safeUri = 'https://microsoft.com/link';
      try { const parsed = new URL(uri); if (parsed.protocol === 'https:' && (parsed.hostname === 'microsoft.com' || parsed.hostname.endsWith('.microsoft.com') || parsed.hostname === 'live.com' || parsed.hostname.endsWith('.live.com'))) safeUri = parsed.href; } catch {}
      $('authLink').href = safeUri;
      $('authCode').textContent = message.userCode || 'Check Microsoft sign-in';
      $('authMessage').textContent = message.message || 'Open Microsoft’s official sign-in page and enter this one-time code.';
      $('authPanel').classList.remove('hidden');
      setSessionState('', 'Microsoft sign-in needed');
    } else if (message.type === 'status') {
      setSessionState(message.state === 'spawned' ? 'online' : '', message.text || message.state || 'Working');
      if (message.state === 'spawned') {
        $('authPanel').classList.add('hidden');
        if (message.username) $('botTitle').textContent = message.username;
        if (!sessionStartedAt) {
          const suppliedLimit = Number(message.sessionLimitSeconds);
          sessionLimitSeconds = Number.isFinite(suppliedLimit) && suppliedLimit > 0
            ? Math.floor(suppliedLimit)
            : 600;
          sessionStartedAt = Date.now();
          clearInterval(sessionClock);
          sessionClock = setInterval(updateClock, 1000);
          updateClock();
        }
      } else if (message.state === 'ended' || message.state === 'stopped' || message.state === 'error') {
        document.title = 'JJ Bot | Resetting…';
        clearInterval(sessionClock);
        sessionClock = null;
      }
    } else if (message.type === 'chat') {
      addChat(message.username || 'SERVER', message.message || '', message.time || new Date().toLocaleTimeString());
    } else if (message.type === 'snapshot') {
      updateSnapshot(message);
    } else if (message.type === 'players') {
      updatePlayers(message.players || []);
    } else if (message.type === 'error') {
      toast(message.message || 'Backend error');
      addChat('SYSTEM', message.message || 'Backend error', new Date().toLocaleTimeString());
    }
  }
  function addChat(name, message, time) {
    const log = $('chatLog');
    const empty = log.querySelector('.chat-empty');
    if (empty) empty.remove();
    const line = document.createElement('div'); line.className = 'chat-line';
    const t = document.createElement('span'); t.className='chat-time'; t.textContent='[' + time + '] ';
    const n = document.createElement('span'); n.className='chat-name'; n.textContent=String(name).slice(0,40) + ': ';
    const m = document.createElement('span'); m.textContent=String(message).slice(0,250);
    line.append(t,n,m); log.appendChild(line);
    while (log.children.length > 100) log.removeChild(log.firstChild);
    log.scrollTop=log.scrollHeight;
  }
  function updateSnapshot(s) {
    const p = s.position || {};
    $('coordX').textContent = formatNum(p.x); $('coordY').textContent = formatNum(p.y); $('coordZ').textContent = formatNum(p.z);
    $('health').textContent = s.health == null ? '—' : formatNum(s.health);
    if (Array.isArray(s.players)) updatePlayers(s.players);
    drawRadar(s);
  }
  function formatNum(value) { return Number.isFinite(Number(value)) ? Number(value).toFixed(1) : '—'; }
  function updatePlayers(list) {
    const current = $('followPlayer').value;
    const select = $('followPlayer');
    select.innerHTML = '';
    const names = list.map((p) => typeof p === 'string' ? p : p.username).filter(Boolean).filter((n) => /^[A-Za-z0-9_]{1,16}$/.test(n));
    if (!names.length) { select.add(new Option('No visible players', '')); return; }
    for (const name of names) select.add(new Option(name, name));
    if (names.includes(current)) select.value = current;
  }
  function updateClock() {
    if (!sessionStartedAt) return;
    const elapsed = Math.floor((Date.now() - sessionStartedAt) / 1000);
    const remaining = Math.max(0, sessionLimitSeconds - elapsed);
    const clockText = Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0');
    $('timerLabel').textContent = clockText + ' remaining';
    document.title = remaining > 0
      ? 'JJ Bot | ' + clockText + ' left'
      : 'JJ Bot | Resetting…';
    if (remaining === 0) {
      clearInterval(sessionClock);
      sessionClock = null;
    }
  }

  const canvas = $('radar');
  const ctx = canvas.getContext('2d');
  function drawRadar(snapshot) {
    const w=canvas.width,h=canvas.height; ctx.clearRect(0,0,w,h);
    ctx.fillStyle='#0b111b'; ctx.fillRect(0,0,w,h);
    ctx.strokeStyle='#25334a'; ctx.lineWidth=1;
    for(let x=0;x<w;x+=40){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();}
    for(let y=0;y<h;y+=40){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
    const cx=w/2,cy=h/2; ctx.strokeStyle='#4b5872';
    ctx.beginPath();ctx.arc(cx,cy,95,0,Math.PI*2);ctx.stroke();
    ctx.beginPath();ctx.arc(cx,cy,185,0,Math.PI*2);ctx.stroke();
    ctx.beginPath();ctx.moveTo(cx,0);ctx.lineTo(cx,h);ctx.moveTo(0,cy);ctx.lineTo(w,cy);ctx.stroke();
    const pos=snapshot.position||{}; const px=Number(pos.x)||0,pz=Number(pos.z)||0; const scale=3.0;
    for(const player of (snapshot.players||[])){
      if(!player.position) continue;
      const dx=(Number(player.position.x)-px)*scale, dz=(Number(player.position.z)-pz)*scale;
      const x=cx+dx,y=cy+dz;
      if(x<8||x>w-8||y<8||y>h-8) continue;
      ctx.fillStyle='#ffcb6b';ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#dbe4f3';ctx.font='13px system-ui';ctx.fillText(String(player.username||'Player').slice(0,14),x+11,y-9);
    }
    ctx.fillStyle='#6ce4d0';ctx.beginPath();ctx.arc(cx,cy,9,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle='#d1fff6';ctx.lineWidth=2;ctx.stroke();
    ctx.fillStyle='#9aa9be';ctx.font='12px system-ui';ctx.fillText('BOT',cx+13,cy+4);
  }
  function resetStick() { $('stickKnob').style.transform='translate(-50%,-50%)'; }
  function setStick(x,y) {
    const r=67; $('stickKnob').style.transform=`translate(calc(-50% + ${x*r}px),calc(-50% + ${y*r}px))`;
    const dead=.24;
    control('forward', y < -dead); control('back', y > dead); control('left', x < -dead); control('right', x > dead);
  }
  function setupStick() {
    const stick=$('stick'); let pointer=null;
    const update=(e)=>{const rect=stick.getBoundingClientRect();let x=(e.clientX-(rect.left+rect.width/2))/(rect.width*.36);let y=(e.clientY-(rect.top+rect.height/2))/(rect.height*.36);const m=Math.hypot(x,y);if(m>1){x/=m;y/=m;}setStick(x,y);};
    stick.addEventListener('pointerdown',(e)=>{e.preventDefault();pointer=e.pointerId;stick.setPointerCapture(pointer);update(e);});
    stick.addEventListener('pointermove',(e)=>{if(pointer===e.pointerId)update(e);});
    const up=(e)=>{if(pointer===e.pointerId){pointer=null;setStick(0,0);resetStick();}};
    stick.addEventListener('pointerup',up);stick.addEventListener('pointercancel',up);stick.addEventListener('lostpointercapture',()=>{pointer=null;setStick(0,0);resetStick();});
  }

  $('connectButton').addEventListener('click', connect);
  holdButton($('jumpButton'),'jump');
  for(const key of ['sprint','sneak']) $(key+'Button').addEventListener('click',()=>{toggles[key]=!toggles[key];updateToggleButtons();send({type:'control',control:key,enabled:toggles[key]});});
  $('followButton').addEventListener('click',()=>{const name=$('followPlayer').value;if(!name){toast('Choose a visible player first.');return;}send({type:'follow',username:name});});
  $('stopFollowButton').addEventListener('click',()=>send({type:'unfollow'}));
  $('stopButton').addEventListener('click',()=>{if(socket&&socket.readyState===WebSocket.OPEN)send({type:'stop'});if(socket)socket.close();});
  $('chatForm').addEventListener('submit',(e)=>{e.preventDefault();const input=$('chatInput');const message=input.value.trim();if(!message)return;if(send({type:'chat',message}))input.value='';});
  setupStick();

  // Desktop keyboard support: WASD + Space. Ignore typing fields.
  const keyMap={w:'forward',s:'back',a:'left',d:'right',' ':'jump'};
  window.addEventListener('keydown',(e)=>{if(e.repeat||e.target.matches('input,textarea,select'))return;const controlName=keyMap[e.key.toLowerCase()];if(controlName){e.preventDefault();control(controlName,true);}});
  window.addEventListener('keyup',(e)=>{const controlName=keyMap[e.key.toLowerCase()];if(controlName){e.preventDefault();control(controlName,false);}});
  window.addEventListener('blur',clearInputs);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearInputs();});
  window.addEventListener('pagehide',()=>{try{if(socket&&socket.readyState===WebSocket.OPEN)send({type:'stop'});socket?.close();}catch{}});
  window.addEventListener('beforeunload',()=>{try{socket?.close();}catch{}});

  if(!backend||backend.includes('YOUR-BACKEND-HOST')) {
    setService(false,'Backend not configured');
    $('setupHint').textContent='Deploy the backend, then set BACKEND_URL in config.js.';
  } else {
    setService(true,'Backend configured');
    $('setupHint').textContent='The backend is configured. A session ends when this page disconnects or its time limit is reached.';
  }
})();
