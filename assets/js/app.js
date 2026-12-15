(() => {
  "use strict";
  const cfg = window.APP_CONFIG || {};
  const $ = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => [...root.querySelectorAll(s)];
  const rupiah = n => new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(Number(n||0));
  const dateFmt = d => d ? new Date(`${d}T00:00:00+07:00`).toLocaleDateString("id-ID",{day:"2-digit",month:"short",year:"numeric",timeZone:"Asia/Jakarta"}) : "-";
  let db, session, profile, members=[], activities=[], itemsByActivity={}, currentPage="dashboard", editingPhotos=[];
  const toast = (msg, bad=false) => { const el=$("#toast"); el.textContent=msg; el.className=`toast show ${bad?"error":""}`; setTimeout(()=>el.className="toast",3200); };
  const escapeHtml = s => String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const isAdmin = () => profile?.role === "admin";
  const todayWIB = () => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Jakarta",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const money = n => rupiah(n);
  const showApp = () => { $("#appScreen").classList.remove("hidden"); };
  function syncAdminUI(){
    $$(".admin-only").forEach(el=>el.classList.toggle("hidden",!isAdmin()));
    $("#adminLoginBtn").textContent=isAdmin()?"Keluar Admin":"Login Admin";
    $("#adminLoginBtn").classList.toggle("btn-ghost",isAdmin());
    $("#adminLoginBtn").classList.toggle("btn-primary",!isAdmin());
    if(isAdmin()){
      $("#userEmail").textContent=profile.full_name||profile.email||"Administrator";
      $("#userRole").textContent="Administrator";
      $("#userAvatar").textContent=(profile.full_name||profile.email||"A").charAt(0).toUpperCase();
    }
  }
  const requireConfig = () => {
    if (!window.supabase || !cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("PASTE_") || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.includes("PASTE_")) {
      $("#pageContent").innerHTML='<div class="notice warning">Konfigurasi Supabase belum diisi. Buka <b>assets/js/config.js</b>, lalu masukkan Project URL dan Publishable/anon key.</div>';
      return false;
    }
    return true;
  };

  async function init() {
    showApp();
    if (!requireConfig()) return;
    db = window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
    $("#loginForm").addEventListener("submit", login);
    $("#adminLoginBtn").addEventListener("click",async()=>{
      if(isAdmin()){await logout();return;}
      $("#adminLoginDialog").showModal();
    });
    $("#mobileMenu").addEventListener("click",()=>$(".sidebar").classList.toggle("open"));
    $$(".nav-link").forEach(btn=>btn.addEventListener("click",()=>navigate(btn.dataset.page)));
    $$("[data-close]").forEach(btn=>btn.addEventListener("click",()=>$("#"+btn.dataset.close).close()));
    $("#addItemBtn").addEventListener("click",()=>addItemRow());
    $("#itemRows").addEventListener("input",updateTotal);
    $("#itemRows").addEventListener("click",e=>{if(e.target.matches("[data-remove-item]")){e.target.closest(".item-row").remove();updateTotal();}});
    $("#recordForm").addEventListener("submit",saveRecord);
    $("#recordPhotos").addEventListener("change",()=>toast(`${$("#recordPhotos").files.length} foto dipilih. Foto akan dikompres saat disimpan.`));
    db.auth.onAuthStateChange(async(_event,newSession)=>{
      session=newSession;
      if(!newSession){profile=null;syncAdminUI();await loadBase();await navigate(currentPage);}
    });
    const {data:{session:s},error}=await db.auth.getSession();
    if(error) toast(error.message,true);
    session=s||null;
    if(session) await enterApp();
    else {syncAdminUI();await loadBase();await navigate("dashboard");}
  }

  async function login(e) {
    e.preventDefault();
    const email=$("#loginEmail").value.trim(),password=$("#loginPassword").value;
    const btn=$('button[type="submit"]',e.currentTarget);btn.disabled=true;btn.textContent="Memeriksa...";
    const {data,error}=await db.auth.signInWithPassword({email,password});
    btn.disabled=false;btn.textContent="Login Admin";
    if(error){toast("Login gagal: "+error.message,true);return;}
    session=data.session;
    const {data:admin,error:profileError}=await db.from("profiles").select("id,email,full_name,role").eq("id",session.user.id).eq("role","admin").maybeSingle();
    if(profileError||!admin){
      await db.auth.signOut();session=null;profile=null;
      toast("Akun ini bukan akun administrator.",true);return;
    }
    profile=admin;$("#adminLoginDialog").close();syncAdminUI();
    toast("Login admin berhasil.");await loadBase();await navigate(currentPage);
  }
  async function logout(){
    await db.auth.signOut();session=null;profile=null;syncAdminUI();
    toast("Anda keluar dari mode admin.");await loadBase();await navigate(currentPage);
  }
  async function enterApp(){
    const {data,error}=await db.from("profiles").select("id,email,full_name,role").eq("id",session.user.id).eq("role","admin").maybeSingle();
    if(error||!data){await db.auth.signOut();session=null;profile=null;syncAdminUI();toast("Sesi bukan administrator. Website tetap dapat dilihat publik.",true);await loadBase();await navigate("dashboard");return;}
    profile=data;syncAdminUI();showApp();await loadBase();await navigate("dashboard");
  }

  async function loadBase(){
    const [m,a]=await Promise.all([
      db.from("public_members").select("id,name,is_active").eq("is_active",true).order("name"),
      db.from("activity_totals").select("*").order("activity_date",{ascending:false}).limit(500)
    ]);
    if(m.error) toast("Gagal memuat anggota: "+m.error.message,true);
    if(a.error) toast("Gagal memuat catatan: "+a.error.message,true);
    members=m.data||[]; activities=a.data||[];
    const ids=activities.map(x=>x.id);
    itemsByActivity={};
    if(ids.length){const {data,error}=await db.from("activity_items").select("*").in("activity_id",ids).order("created_at");if(!error)(data||[]).forEach(it=>(itemsByActivity[it.activity_id]??=[]).push(it));}
  }

  async function refresh(){await loadBase();await renderPage();}
  async function navigate(page){
    if(["activity"].includes(page)&&!isAdmin()) return;
    currentPage=page; $$(".nav-link").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
    $("#pageTitle").textContent=({dashboard:"Dashboard",records:"Catatan Kegiatan",members:"Data Anggota",reports:"Laporan Bulanan",payments:"Pembayaran",activity:"Aktivitas Admin"})[page]||"Dashboard";
    $(".sidebar").classList.remove("open"); await renderPage();
  }
  async function renderPage(){
    const target=$("#pageContent"); target.innerHTML='<div class="loading">Memuat data...</div>';
    if(currentPage==="dashboard") target.innerHTML=dashboardHTML();
    else if(currentPage==="records") target.innerHTML=recordsHTML();
    else if(currentPage==="members") target.innerHTML=membersHTML();
    else if(currentPage==="reports") target.innerHTML=reportsHTML();
    else if(currentPage==="payments") target.innerHTML=paymentsHTML();
    else if(currentPage==="activity") await renderAudit(target);
    bindPageEvents();
  }
  const monthKey=d=>String(d||"").slice(0,7);
  const currentMonth=todayWIB().slice(0,7);
  function dashboardHTML(){
    const month=activities.filter(a=>monthKey(a.activity_date)===currentMonth);
    const qty=month.reduce((s,a)=>s+Number(a.total_quantity||0),0), total=month.reduce((s,a)=>s+Number(a.total_amount||0),0);
    const paid=month.reduce((s,a)=>s+Number(a.paid_amount||0),0);
    const people=new Set(month.map(a=>a.member_name)).size;
    const recent=activities.slice(0,6);
    return `<div class="stats-grid">
      ${stat("Total pengeluaran bulan ini",money(total),"↗")}
      ${stat("Jumlah barang bulan ini",qty+" barang","▣")}
      ${stat("Sudah dibayar",money(paid),"✓")}
      ${stat("Anggota aktif bulan ini",people+" orang","♙")}
    </div>
    <section class="panel"><div class="panel-head"><div><p class="eyebrow">RINGKASAN</p><h3>Aktivitas terbaru</h3></div><button class="btn btn-soft btn-small" data-go="records">Lihat semua</button></div>${recent.length?recent.map(activityCard).join(""):empty("Belum ada catatan kegiatan.")}</section>
    <section class="panel"><div class="panel-head"><div><p class="eyebrow">PERIODE</p><h3>Rekap bulan berjalan</h3></div><span class="pill">${currentMonth}</span></div><div class="progress-row"><span>Belum dibayar</span><strong>${money(Math.max(0,total-paid))}</strong></div><div class="progress"><i style="width:${total?Math.min(100,paid/total*100):0}%"></i></div><p class="muted small">${total?Math.round(paid/total*100):0}% dari total tagihan bulan ini telah dibayar.</p></section>`;
  }
  function stat(label,value,icon){return `<article class="stat-card"><div class="stat-icon">${icon}</div><p>${label}</p><strong>${value}</strong></article>`;}
  function activityCard(a){
    const photos=Array.isArray(a.photos)?a.photos:[];
    return `<article class="activity-row"><div class="activity-thumb">${photos[0]?`<img src="${escapeHtml(photoUrl(photos[0]))}" alt="Dokumentasi">`:"<span>▧</span>"}</div><div class="activity-info"><strong>${escapeHtml(a.member_name||"Anggota")}</strong><p>${escapeHtml(a.address||"-")}</p><small>${dateFmt(a.activity_date)} · ${Number(a.total_quantity||0)} barang</small></div><div class="activity-value"><strong>${money(a.total_amount)}</strong><button class="text-btn" data-detail="${a.id}">Detail</button></div></article>`;
  }
  function photoUrl(path){return db.storage.from(cfg.STORAGE_BUCKET).getPublicUrl(path).data.publicUrl;}
  function empty(msg){return `<div class="empty-state"><div>▤</div><strong>${escapeHtml(msg)}</strong></div>`;}
  function recordsHTML(){
    return `<section class="panel"><div class="panel-head wrap"><div><p class="eyebrow">ARSIP KEGIATAN</p><h3>Semua catatan</h3><p class="muted small">Catatan dikelompokkan berdasarkan anggota dan periode.</p></div>${isAdmin()?'<button class="btn btn-primary" id="newRecordBtn">+ Tambah kegiatan</button>':""}</div><div class="toolbar"><input id="recordSearch" placeholder="Cari nama, alamat, atau barang..."><input id="recordMonth" type="month" value="${currentMonth}"><button class="btn btn-soft btn-small" id="clearRecordFilter">Reset</button></div><div id="recordList">${activities.length?activities.map(activityCard).join(""):empty("Belum ada catatan.")}</div></section>`;
  }
  function membersHTML(){
    const grouped={}; activities.forEach(a=>{const k=a.member_id;grouped[k]??={name:a.member_name||"Anggota",qty:0,total:0,count:0};grouped[k].qty+=Number(a.total_quantity||0);grouped[k].total+=Number(a.total_amount||0);grouped[k].count++;});
    const cards=members.map(m=>{const g=grouped[m.id]||{qty:0,total:0,count:0};return `<article class="member-card"><div class="avatar large">${escapeHtml(m.name.charAt(0).toUpperCase())}</div><div class="member-main"><strong>${escapeHtml(m.name)}</strong><small>${g.count} kegiatan · ${g.qty} barang</small></div><div class="member-total"><strong>${money(g.total)}</strong><small>Total tercatat</small><button class="text-btn" data-member-history="${escapeHtml(m.name)}">Riwayat</button></div></article>`;}).join("");
    return `<section class="panel"><div class="panel-head"><div><p class="eyebrow">DIREKTORI</p><h3>Data anggota</h3></div>${isAdmin()?'<button class="btn btn-primary btn-small" id="addMemberBtn">+ Anggota</button>':""}</div><div id="memberList" class="member-list">${cards||empty("Belum ada anggota.")}</div>${isAdmin()?`<form id="memberForm" class="inline-form hidden"><input id="newMemberName" placeholder="Nama anggota baru" maxlength="100" required><button class="btn btn-primary btn-small">Simpan</button></form>`:""}</section>`;
  }
  function reportsHTML(){
    const months={};activities.forEach(a=>{const k=monthKey(a.activity_date);if(!k)return;months[k]??={count:0,qty:0,total:0,paid:0};months[k].count++;months[k].qty+=Number(a.total_quantity||0);months[k].total+=Number(a.total_amount||0);months[k].paid+=Number(a.paid_amount||0);});
    const rows=Object.entries(months).sort((a,b)=>b[0].localeCompare(a[0])).map(([k,v])=>`<tr><td><strong>${monthLabel(k)}</strong></td><td>${v.count}</td><td>${v.qty}</td><td>${money(v.total)}</td><td>${money(v.paid)}</td><td>${money(v.total-v.paid)}</td></tr>`).join("");
    return `<section class="panel"><div class="panel-head"><div><p class="eyebrow">REKAP BERKALA</p><h3>Laporan bulanan</h3></div><div class="export-actions"><button class="btn btn-soft btn-small" id="exportExcel">Unduh Excel</button><button class="btn btn-soft btn-small" id="exportPdf">Cetak / PDF</button></div></div><div class="table-wrap"><table><thead><tr><th>Bulan</th><th>Kegiatan</th><th>Barang</th><th>Total</th><th>Lunas</th><th>Sisa</th></tr></thead><tbody>${rows||'<tr><td colspan="6">Belum ada data.</td></tr>'}</tbody></table></div><h4 class="subheading">Rincian per anggota</h4><div class="toolbar"><input id="reportMonth" type="month" value="${currentMonth}"></div><div id="memberReport">${memberReportHTML(currentMonth)}</div></section>`;
  }
  function monthLabel(k){const [y,m]=k.split("-").map(Number);return new Date(y,m-1,1).toLocaleDateString("id-ID",{month:"long",year:"numeric"});}
  function memberReportHTML(k){
    const g={};activities.filter(a=>monthKey(a.activity_date)===k).forEach(a=>{const id=a.member_id;g[id]??={name:a.member_name||"Anggota",qty:0,total:0,paid:0};g[id].qty+=Number(a.total_quantity||0);g[id].total+=Number(a.total_amount||0);g[id].paid+=Number(a.paid_amount||0);});
    const rows=Object.values(g).map(x=>`<tr><td>${escapeHtml(x.name)}</td><td>${x.qty}</td><td>${money(x.total)}</td><td>${money(x.paid)}</td><td>${money(x.total-x.paid)}</td></tr>`).join("");
    return `<div class="table-wrap"><table><thead><tr><th>Anggota</th><th>Barang</th><th>Total</th><th>Lunas</th><th>Sisa</th></tr></thead><tbody>${rows||'<tr><td colspan="5">Tidak ada aktivitas pada bulan ini.</td></tr>'}</tbody></table></div>`;
  }
  function paymentsHTML(){
    const rows=activities.map(a=>`<tr><td>${escapeHtml(a.member_name||"-")}</td><td>${dateFmt(a.activity_date)}</td><td>${money(a.total_amount)}</td><td>${money(a.paid_amount)}</td><td><span class="status ${Number(a.paid_amount)>=Number(a.total_amount)&&Number(a.total_amount)>0?"paid":"unpaid"}">${Number(a.paid_amount)>=Number(a.total_amount)&&Number(a.total_amount)>0?"Lunas":"Belum lunas"}</span></td><td>${isAdmin()?`<button class="text-btn" data-payment="${a.id}">Atur</button>`:"-"}</td></tr>`).join("");
    return `<section class="panel"><div class="panel-head"><div><p class="eyebrow">MONITORING TAGIHAN</p><h3>Pembayaran per kegiatan</h3></div></div><div class="table-wrap"><table><thead><tr><th>Anggota</th><th>Tanggal</th><th>Tagihan</th><th>Dibayar</th><th>Status</th><th></th></tr></thead><tbody>${rows||'<tr><td colspan="6">Belum ada data.</td></tr>'}</tbody></table></div></section>`;
  }
  async function renderAudit(target){
    const {data,error}=await db.from("activity_logs").select("*").order("created_at",{ascending:false}).limit(100);
    target.innerHTML=`<section class="panel"><div class="panel-head"><div><p class="eyebrow">KEAMANAN & TRANSPARANSI</p><h3>Aktivitas admin</h3></div></div>${error?`<div class="notice warning">${escapeHtml(error.message)}</div>`:(data||[]).map(x=>`<div class="audit-row"><strong>${escapeHtml(x.action)}</strong><span>${escapeHtml(x.table_name)} · ${dateFmt(x.created_at?.slice(0,10))}</span><small>${escapeHtml(x.actor_email||"Admin")}</small></div>`).join("")||empty("Belum ada aktivitas.")}</section>`;
  }

  function bindPageEvents(){
    $$("[data-go]").forEach(b=>b.onclick=()=>navigate(b.dataset.go));
    $$("[data-detail]").forEach(b=>b.onclick=()=>showDetail(b.dataset.detail));
    $$("[data-member-history]").forEach(b=>b.onclick=async()=>{const name=b.dataset.memberHistory;await navigate("records");if($("#recordSearch")){$("#recordSearch").value=name;filterRecords();}});
    if($("#newRecordBtn"))$("#newRecordBtn").onclick=()=>openRecord();
    if($("#addMemberBtn"))$("#addMemberBtn").onclick=()=>$("#memberForm").classList.toggle("hidden");
    if($("#memberForm"))$("#memberForm").onsubmit=addMember;
    if($("#recordSearch"))$("#recordSearch").oninput=filterRecords;
    if($("#recordMonth"))$("#recordMonth").onchange=filterRecords;
    if($("#clearRecordFilter"))$("#clearRecordFilter").onclick=()=>{$("#recordSearch").value="";$("#recordMonth").value="";filterRecords();};
    if($("#reportMonth"))$("#reportMonth").onchange=()=>$("#memberReport").innerHTML=memberReportHTML($("#reportMonth").value);
    if($("#exportExcel"))$("#exportExcel").onclick=exportExcel;
    if($("#exportPdf"))$("#exportPdf").onclick=exportPDF;
    $$("[data-payment]").forEach(b=>b.onclick=()=>setPayment(b.dataset.payment));
  }
  function filterRecords(){
    const q=($("#recordSearch")?.value||"").toLowerCase(),m=$("#recordMonth")?.value||"";
    const filtered=activities.filter(a=>(!m||monthKey(a.activity_date)===m)&&(`${a.member_name} ${a.address} ${(itemsByActivity[a.id]||[]).map(x=>x.item_name).join(" ")}`).toLowerCase().includes(q));
    $("#recordList").innerHTML=filtered.map(activityCard).join("")||empty("Catatan tidak ditemukan.");
    $$("[data-detail]").forEach(b=>b.onclick=()=>showDetail(b.dataset.detail));
  }
  function addItemRow(item={}) {
    const row=document.createElement("div");row.className="item-row";
    row.innerHTML=`<input class="item-name" placeholder="Nama barang" maxlength="100" value="${escapeHtml(item.item_name||"")}" required><input class="item-qty" type="number" min="1" max="999" value="${Number(item.quantity||1)}" required aria-label="Jumlah"><span class="item-price">${money(cfg.UNIT_PRICE||25000)}</span><button type="button" class="remove-item" data-remove-item aria-label="Hapus barang">×</button>`;
    $("#itemRows").append(row);updateTotal();
  }
  function updateTotal(){
    const rows=$$(".item-row");let q=0;rows.forEach(r=>q+=Math.max(0,Number($(".item-qty",r).value||0)));
    $("#totalQty").textContent=`${q} barang`;$("#totalAmount").textContent=money(q*(cfg.UNIT_PRICE||25000));
  }
  async function openRecord(id=null){
    if(!isAdmin())return;
    $("#recordForm").reset();$("#recordId").value=id||"";$("#recordDate").value=todayWIB();$("#itemRows").innerHTML="";editingPhotos=[];
    $("#recordMember").innerHTML='<option value="">Pilih anggota</option>'+members.map(m=>`<option value="${m.id}">${escapeHtml(m.name)}</option>`).join("");
    $("#existingPhotos").innerHTML="";$("#recordDialogTitle").textContent=id?"Edit kegiatan":"Tambah kegiatan";
    if(id){
      const a=activities.find(x=>x.id===id);if(!a)return;
      $("#recordMember").value=a.member_id;$("#recordDate").value=a.activity_date;$("#recordAddress").value=a.address||"";$("#recordNotes").value=a.notes||"";
      editingPhotos=Array.isArray(a.photos)?[...a.photos]:[];
      (itemsByActivity[id]||[]).forEach(x=>addItemRow(x));$("#paymentStatus").value=Number(a.paid_amount)>=Number(a.total_amount)&&Number(a.total_amount)>0?"paid":"unpaid";
      $("#existingPhotos").innerHTML=editingPhotos.map((p,i)=>`<div class="photo-chip"><img src="${escapeHtml(photoUrl(p))}" alt="Foto"><button type="button" data-remove-photo="${i}">×</button></div>`).join("");
      $$("[data-remove-photo]").forEach(b=>b.onclick=()=>{editingPhotos.splice(Number(b.dataset.removePhoto),1);b.closest(".photo-chip").remove();});
    } else addItemRow();
    $("#recordDialog").showModal();
  }
  async function compressImage(file){
    return new Promise((resolve,reject)=>{const img=new Image(),url=URL.createObjectURL(file);img.onload=()=>{const max=1600,scale=Math.min(1,max/Math.max(img.width,img.height)),canvas=document.createElement("canvas");canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>{URL.revokeObjectURL(url);blob?resolve(blob):reject(new Error("Gagal memproses foto"));},"image/jpeg",.82);};img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error("File gambar tidak valid"));};img.src=url;});
  }
  async function uploadPhotos(files){
    const paths=[];
    for(const file of files){
      if(!file.type.startsWith("image/"))throw new Error("Hanya file gambar yang diperbolehkan.");
      if(file.size>12*1024*1024)throw new Error("Ukuran foto maksimal 12 MB sebelum kompresi.");
      const blob=await compressImage(file),path=`${session.user.id}/${crypto.randomUUID()}.jpg`;
      const {error}=await db.storage.from(cfg.STORAGE_BUCKET).upload(path,blob,{contentType:"image/jpeg",upsert:false});
      if(error)throw error;paths.push(path);
    }
    return paths;
  }
  async function saveRecord(e){
    e.preventDefault();if(!isAdmin())return;
    const id=$("#recordId").value,memberId=$("#recordMember").value;
    const rows=$$(".item-row").map(r=>({item_name:$(".item-name",r).value.trim(),quantity:Number($(".item-qty",r).value),unit_price:Number(cfg.UNIT_PRICE||25000)}));
    if(!memberId||!rows.length||rows.some(x=>!x.item_name||!Number.isInteger(x.quantity)||x.quantity<1)){toast("Lengkapi anggota dan daftar barang.",true);return;}
    const btn=$('button[type="submit"]',e.currentTarget);btn.disabled=true;btn.textContent="Menyimpan...";
    try{
      const newPhotos=await uploadPhotos([...$("#recordPhotos").files]),photos=[...editingPhotos,...newPhotos];
      const payload={member_id:memberId,activity_date:$("#recordDate").value,address:$("#recordAddress").value.trim(),notes:$("#recordNotes").value.trim(),photos};
      let activityId=id;
      if(id){
        const {error}=await db.from("activities").update(payload).eq("id",id);if(error)throw error;
        const {error:delErr}=await db.from("activity_items").delete().eq("activity_id",id);if(delErr)throw delErr;
      } else {
        const {data,error}=await db.from("activities").insert(payload).select("id").single();if(error)throw error;activityId=data.id;
      }
      const {error:itemErr}=await db.from("activity_items").insert(rows.map(x=>({...x,activity_id:activityId})));if(itemErr)throw itemErr;
      const {data:totals}=await db.from("activity_totals").select("total_amount").eq("id",activityId).single();
      const paid=$("#paymentStatus").value==="paid"?Number(totals?.total_amount||rows.reduce((s,x)=>s+x.quantity*x.unit_price,0)):0;
      const {error:payErr}=await db.from("payments").upsert({activity_id:activityId,paid_amount:paid,updated_by:session.user.id},{onConflict:"activity_id"});if(payErr)throw payErr;
      $("#recordDialog").close();toast("Catatan berhasil disimpan.");await refresh();
    }catch(err){toast("Gagal menyimpan: "+err.message,true);}
    finally{btn.disabled=false;btn.textContent="Simpan Catatan";}
  }
  async function addMember(e){
    e.preventDefault();if(!isAdmin())return;const name=$("#newMemberName").value.trim();if(!name)return;
    const {error}=await db.from("members").insert({name});
    if(error){toast("Gagal menambah anggota: "+error.message,true);return;}
    toast("Anggota ditambahkan.");await refresh();
  }
  async function showDetail(id){
    const a=activities.find(x=>x.id===id);if(!a)return;
    const items=itemsByActivity[id]||[],photos=Array.isArray(a.photos)?a.photos:[];
    $("#detailTitle").textContent=a.member_name||"Detail kegiatan";
    $("#detailBody").innerHTML=`<div class="detail-meta"><span>${dateFmt(a.activity_date)}</span><span>${escapeHtml(a.address||"-")}</span></div><div class="detail-items">${items.map(x=>`<div><span>${escapeHtml(x.item_name)} × ${x.quantity}</span><strong>${money(x.quantity*x.unit_price)}</strong></div>`).join("")}</div><div class="detail-total"><span>${a.total_quantity} barang</span><strong>${money(a.total_amount)}</strong></div>${a.notes?`<p class="muted">${escapeHtml(a.notes)}</p>`:""}<div class="detail-photos">${photos.map(p=>`<img src="${escapeHtml(photoUrl(p))}" alt="Dokumentasi">`).join("")}</div>${isAdmin()?`<div class="modal-actions"><button class="btn btn-soft" id="editDetail">Edit catatan</button><button class="btn btn-danger" id="deleteDetail">Hapus</button></div>`:""}`;
    $("#detailDialog").showModal();
    if(isAdmin()){
      $("#editDetail").onclick=()=>{$("#detailDialog").close();openRecord(id);};
      $("#deleteDetail").onclick=async()=>{if(!confirm("Hapus catatan ini? Tindakan ini akan menghapus rincian barang dan pembayaran. Audit log tetap disimpan."))return;const {error}=await db.from("activities").delete().eq("id",id);if(error){toast(error.message,true);return;}$("#detailDialog").close();toast("Catatan dihapus.");await refresh();};
    }
  }
  async function setPayment(id){
    const a=activities.find(x=>x.id===id);if(!a)return;
    const raw=prompt(`Masukkan jumlah pembayaran (maksimal ${money(a.total_amount)}):`,String(a.total_amount));
    if(raw===null)return;const amount=Number(raw);
    if(!Number.isFinite(amount)||amount<0||amount>Number(a.total_amount)){toast("Nominal pembayaran tidak valid.",true);return;}
    const {error}=await db.from("payments").upsert({activity_id:id,paid_amount:amount,updated_by:session.user.id},{onConflict:"activity_id"});
    if(error){toast(error.message,true);return;}toast("Pembayaran diperbarui.");await refresh();
  }
  function exportRows(){
    return [["Bulan","Nama Anggota","Tanggal","Alamat","Jumlah Barang","Total (Rp)","Dibayar (Rp)","Sisa (Rp)"],
      ...activities.map(a=>[monthKey(a.activity_date),a.member_name,a.activity_date,a.address,a.total_quantity,a.total_amount,a.paid_amount,Number(a.total_amount)-Number(a.paid_amount)])];
  }
  function exportExcel(){
    if(!window.XLSX){toast("Library Excel belum termuat. Coba muat ulang halaman.",true);return;}
    const ws=XLSX.utils.aoa_to_sheet(exportRows()),wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,ws,"Laporan Kegiatan");
    XLSX.writeFile(wb,`laporan-gift-sebro-${todayWIB()}.xlsx`);
  }
  function exportPDF(){
    const rows=exportRows(),win=window.open("","_blank");
    if(!win){toast("Izinkan pop-up browser untuk membuat PDF.",true);return;}
    const body=rows.slice(1).map(r=>`<tr>${r.map(v=>`<td>${escapeHtml(v)}</td>`).join("")}</tr>`).join("");
    win.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Laporan Gift Sebro</title><style>
      body{font:12px Arial,sans-serif;padding:28px;color:#17212b}h1{font-size:18px;margin-bottom:4px}p{color:#667;margin-top:0}
      table{border-collapse:collapse;width:100%;margin-top:20px}th,td{border:1px solid #d8dee4;padding:8px;text-align:left;font-size:10px}
      th{background:#eef2f5}@media print{body{padding:0}@page{size:landscape;margin:12mm}}
      </style></head><body><h1>CATATAN PENGELUARAN GIFT SEBRO ITC BSD</h1><p>Laporan dibuat: ${escapeHtml(todayWIB())} (WIB)</p>
      <table><thead><tr>${rows[0].map(v=>`<th>${escapeHtml(v)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>
      <script>window.onload=()=>window.print()<\/script></body></html>`);
    win.document.close();
  }

  document.addEventListener("DOMContentLoaded",init);
})(); 
