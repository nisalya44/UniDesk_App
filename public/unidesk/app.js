import { occurrenceOn as alarmOn } from './alarm-rules.js';
import { createBackup, readBackup, validateState } from './backup.js';
import { collectPdfData, replacePdfData } from './viewer/study-backup.js';
import { mountHeroFx } from './hero-fx.js';
import { closeTop } from './close-top.js';
import { windowAction } from './window-actions.js';
import { showPinned } from './pinned-restore.js';
import * as SC from './viewer/shortcuts-rules.js';
import { moduleOptions, inScope, validScope, isScope } from './module-picker.js';
import { CAL_TYPES, calendarEntries, weekDates, hourRows } from './calendar-rules.js';
import { CATEGORIES, FILTERS, todoItems, filterTodos, sortTodos, todoProgress, isOverdue, toggleAssignment } from './todo-rules.js';
import { SECTIONS, SECTION_IDS, pickSections, selectRecords, countItems, availableSections, mergeSections } from './backup-sections.js';
import * as auto from './auto-backup.js';
import { initSync } from './sync-glue.js';   // sync between devices through the person's own Google Drive
// v8: exam timetable + reminders. Pure logic lives in these files (see the comment at the top of each).
import { readPdfDocument, readPdfLines, renderPdfPages } from './pdf-reader.js';                                 // PDF -> text + positions + day bars (bundled pdf.js, works offline)
import { parseTimetableDocument } from './timetable-parser.js';                   // PDF content -> exam entries (table mode or line mode)
import { examStatus, examWindow, timetablePhase, examReminderPlan, describeExam, EXAM_LEADS, defaultExamLeads, normalizeCustomLeads, validateCustomLead, dueReminders, settlePastReminders, scheduleKey, describeLead, leadMinutes, MAX_CUSTOM_LEADS } from './exam-rules.js';
import { nextAlarmAt, dueAlarm, describeRepeat, localISO } from './alarm-rules.js'; // alarm clock rules
import { resolveAudio, playPlan, describeAudio } from './alarm-audio.js';          // per-reminder audio rules
import { getNote, setNote, MAX_NOTE } from './reminder-notes.js';
import { NOTIF_SOUNDS, NOTIF_MAX_SECONDS, NOTIF_PLAY_CAP_MS, normalizeNotifSound, shouldPlayNotifSound, validateNotifFile } from './notif-sound-rules.js'; // notification sound (separate from alarms)
import { ACTIVITY_SECTIONS, normalizeActivityCfg, activityChannels, createDeduper } from './activity-rules.js'; // app activity notifications                // personal notes
import { MAX_TAGS, classifyFile, parseOnlineUrl, normalizeTags, cleanFields, makeLocalItem, makeOnlineItem, filterMedia, tagCounts, fitSize, formatSize, formatDuration, defaultTitle, defaultLinkTitle, mediaBlobIds, thumbBlobId, totalLocalBytes, PROVIDER_LABEL, SUPPORTED_LINKS_HINT, THUMB_MAX, THUMB_QUALITY, VIDEO_THUMB_TIMEOUT_MS, markLargeForBackup, BACKUP_MEDIA_MAX } from './media-rules.js'; // Media Library
import { UNDO_BULK_LIMIT, UNDO_GESTURE_MS, snapshotOf, diffSnapshots, applyChanges, labelFor, createUndoManager, shortcutAction, isEditableTarget } from './undo-rules.js'; // Undo / Redo
import { HISTORY_RENDER_MAX, makeEntry, normalizeHistory, addEntry, removeEntry, filterHistory, groupByDay, sectionLabel } from './history-rules.js'; // History page
import { renderResultsPage, mountResultsPage, renderModuleExam, mountModuleExam } from './results-page.js';          // Results & Rankings (GPA, class ranking)
import { unzipSync, strFromU8 } from './vendor/fflate.js';
import { openPlayer } from './player/player.js';                                       // Media Library video / audio player
import { mountAudioEditor, decodeAudio, playSection, MAX_TRACK_BYTES } from './audio-editor.js';
import { completeLesson, lessonStatus, setLessonStatus, resetLesson, clearCompletedLessons, timerPhase, smartDistribute, studyStreak } from './study-rules.js';
(() => {
  'use strict';
  const STORAGE_KEY = 'unidesk.workspace.v1';
  const $ = (selector, root=document) => root.querySelector(selector);
  const $$ = (selector, root=document) => [...root.querySelectorAll(selector)];
  const uid = () => (globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const esc = (v='') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const todayISO = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const years = ['First Year','Second Year','Third Year','Fourth Year'];
  const yearColors = ['#7d98ff','#55c8cb','#a78cff','#e8ad70'];
  const initialState = () => ({version:1,flags:{commSkills1:true},profile:{name:'Student',degree:'',university:'',faculty:''},modules:[],assignments:[],notes:[],files:[],media:[],events:[],exams:[],sessions:[],countdowns:[],lessons:[],studyTasks:[],focusLog:[],studyGoals:{daily:60,weekly:300,monthly:1200},examTimetable:null,alarms:[],alertLog:[],settings:{theme:'dark',weekStartsMonday:true,gradeScale:{}}});
  // v-gpa: older saved workspaces get the module that the official semester-1 sheet lists but the seed list lacked
  // (Communication Skills I = ISC 1062 "English", 2 credits), and the two pre-university Intensive modules are marked additional.
  function migrateModules(st){if(!st||!Array.isArray(st.modules))return;st.flags=st.flags||{};
    st.modules.forEach(m=>{if(/^intensive (english|maths)/i.test(m.name||'')&&m.additional===undefined)m.additional=true;});
    if(!st.flags.commSkills1&&!st.modules.some(m=>String(m.code||'').replace(/\s/g,'').toUpperCase()==='ISC1062')){st.modules.push({id:uid(),name:'Communication Skills I (English)',code:'ISC 1062',credits:2,year:1,semester:1,color:'#74a6d9',icon:'Aa',description:'',archived:false,createdAt:new Date().toISOString()});}
    st.flags.commSkills1=true;}
  function loadState(){try{const raw=localStorage.getItem(STORAGE_KEY);if(!raw)return {...initialState(),welcomePending:true};const parsed=JSON.parse(raw);migrateModules(parsed);return {...initialState(),...parsed,profile:{...initialState().profile,...parsed.profile},settings:{...initialState().settings,...parsed.settings,gradeScale:{...(parsed.settings?.gradeScale||{})}}};}catch(e){console.warn('Could not read UniDesk data',e);return initialState();}}
  let state=loadState();
  let examTab = 'Results';   // v8: open tab of the Exams page ('Results' | 'Timetable'); saved with the workspace view
  let page='overview', currentModuleId=null, moduleTab='Overview', assignmentFilter='All', noteQuery='', fileFilter='All', selectedMonth=new Date(), selectedCalendarDate=todayISO(), sidebarOpen=false;
  let openedYears=new Set(['1']), openedSemesters=new Set(['1-1','1-2']);
  let syncGlue=null;   // set up further down; save() must not touch it before then
  const save=()=>{try{undoCapture();}catch(e){console.warn('Undo tracking skipped',e);}try{if(!cloudUser)localStorage.setItem(STORAGE_KEY,JSON.stringify(state));window.parent.postMessage({type:'unidesk-save',data:state},location.origin);try{syncGlue&&syncGlue.touch();}catch{}}catch(e){toast('Browser storage is full. Export your data or remove some large records.','error');}};
  const fmtDate=(date,options={day:'numeric',month:'short',year:'numeric'})=>date?new Date(`${date}T00:00:00`).toLocaleDateString('en-US',options):'—';
  const moduleById=id=>state.modules.find(m=>m.id===id);
  const moduleName=id=>moduleById(id)?.name||'Unassigned module';
  // Module filter of each list page (a module, a whole year or a whole semester).
  let scopes={assignments:'',files:'',notes:'',countdowns:'',tasks:'',exams:''},listQuery={assignments:'',files:''};
  const scoped=(key,items)=>{scopes[key]=validScope(scopes[key],activeModules());return items.filter(i=>inScope(scopes[key],i.moduleId,activeModules()));};
  const scopeSelect=key=>`<select class="select-small" data-scope="${key}" aria-label="Filter by year, semester or module">${moduleOptions(activeModules(),scopes[key],{first:[['','All modules']],scopes:true})}</select>`;
  const scopeModule=key=>scopes[key]&&!isScope(scopes[key])?` data-module-id="${scopes[key]}"`:'';
  const activeModules=()=>state.modules.filter(m=>!m.archived);
  const pendingAssignments=()=>state.assignments.filter(a=>!['Completed','Submitted'].includes(a.status));
  const isOverdue=a=>a.dueDate && a.dueDate<todayISO() && !['Completed','Submitted'].includes(a.status);
  const calculateGPA=()=>{const scale=state.settings.gradeScale||{};const usable=state.exams.filter(e=>e.status==='Released'&&e.grade&&Number(e.credits)>0&&Object.prototype.hasOwnProperty.call(scale,e.grade.trim()));const credits=usable.reduce((n,e)=>n+Number(e.credits),0);return credits?{value:usable.reduce((n,e)=>n+Number(scale[e.grade.trim()])*Number(e.credits),0)/credits,credits,count:usable.length}:null;};
  const initials=s=>(s||'N').split(/\s+/).map(x=>x[0]).join('').slice(0,2).toUpperCase();
  const statusClass=s=>s==='Completed'||s==='Submitted'?'green':s==='In Progress'?'orange':s==='Overdue'?'red':'gray';
  const iconSvg=(symbol)=>`<span aria-hidden="true">${esc(symbol||'◈')}</span>`;
  const yearPath=(year,semester)=>`${years[year-1]} / Semester ${semester}`;

  function toast(message,type='success'){const el=document.createElement('div');el.className=`toast ${type==='error'?'error':''}`;el.textContent=message;$('#toastRegion').append(el);setTimeout(()=>el.remove(),3200);}
  function openSidebar(){sidebarOpen=true;$('#sidebar').classList.add('mobile-open');$('#sidebarBackdrop').classList.add('show');}
  function closeSidebar(){sidebarOpen=false;$('#sidebar').classList.remove('mobile-open');$('#sidebarBackdrop').classList.remove('show');}
  function setPage(next){freshNav=true;page=next;currentModuleId=null;render();closeSidebar();window.scrollTo({top:0,behavior:'smooth'});}
  function navigateModule(id){freshNav=true;currentModuleId=id;moduleTab='Overview';page='module';render();closeSidebar();window.scrollTo({top:0,behavior:'smooth'});}
  function navigateSemester(year,semester){page=`semester-${year}-${semester}`;currentModuleId=null;render();closeSidebar();}
  function pageTitle(){if(page==='overview')return'Overview';if(page==='module')return moduleName(currentModuleId);if(page.startsWith('semester-')){const [,y,s]=page.split('-');return `${years[Number(y)-1]} · Semester ${s}`;}return ({assignments:'Assignments',notes:'My Notes',files:'Resources & Files',media:'Media Library',timetable:'Timetable',calendar:'Calendar',exams:'Exams & Results',results:'Results & Rankings',planner:'Study Planner',settings:'Settings',profile:'My Profile',countdowns:'Countdowns',reminders:'Notifications & Reminders',history:'History'})[page]||'Overview';}
  function renderTree(){
    const chevron='<span class="chev"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></span>';
    const plural=n=>`${n} module${n===1?'':'s'}`;
    const moduleRow=m=>{const active=page==='module'&&currentModuleId===m.id;return `<button class="module-link ${active?'active':''}" data-open-module="${m.id}" title="${esc(m.name)}" ${active?'aria-current="page"':''}>${esc(m.name)}<span class="module-mini-code">${esc(m.additional?'Not in GPA':(m.code||'No code yet'))}</span></button>`;};
    $('#academicTree').innerHTML=years.map((year,i)=>{const y=i+1,mods=activeModules().filter(m=>m.year===y),isOpen=openedYears.has(String(y));
      const semesters=[1,2].map(s=>{const key=`${y}-${s}`,list=mods.filter(m=>m.semester===s),open=openedSemesters.has(key);return `<div><button class="semester-toggle ${page===`semester-${key}`?'active':''}" data-sem-toggle="${key}" aria-expanded="${open}">${chevron}<span class="year-name">Semester ${s}</span><span class="year-count ${list.length?'':'empty'}">${list.length||'Empty'}</span></button><div class="module-links ${open?'open':''}">${list.map(moduleRow).join('')||`<button class="module-link add" data-add-module="${key}">＋ Add module</button>`}</div></div>`;}).join('');
      return `<div class="year-node" style="--year-color:${yearColors[i]}"><button class="year-toggle ${isOpen?'open':''}" data-year-toggle="${y}" aria-expanded="${isOpen}" data-tip="${year} · ${plural(mods.length)}">${chevron}<span class="year-dot"></span><span class="year-name">${year}</span><span class="year-count ${mods.length?'':'empty'}">${mods.length?plural(mods.length):'Empty'}</span></button><div class="semester-list ${isOpen?'open':''}">${semesters}</div></div>`;}).join('');
    const close=$('#collapseYears');close.textContent=openedYears.size?'Close all':'Open all';close.title=close.textContent+' years';
  }
  function render(){pushNav();renderTree();$('#breadcrumbCurrent').textContent=pageTitle();$('#assignmentNavCount').textContent=state.assignments.length;$('#assignmentNavCount').title=`${state.assignments.length} added · ${pendingAssignments().length} still to submit`;$$('.nav-item[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===page));const root=$('#pageContent');root.onclick=null;root.onchange=null;switch(page){case'overview':root.innerHTML=renderOverview();break;case'module':root.innerHTML=renderModule();if(moduleTab==='Exam')mountModuleExam(root,resultsCtx());break;case'assignments':root.innerHTML=renderAssignments();break;case'notes':root.innerHTML=renderNotes();break;case'files':root.innerHTML=renderFiles();break;case'media':root.innerHTML=renderMedia();mediaLoadThumbs();break;case'timetable':root.innerHTML=renderTimetable();break;case'calendar':root.innerHTML=renderCalendar();break;case'exams':root.innerHTML=renderExams();break;case'results':{const rc=resultsCtx();root.innerHTML=renderResultsPage(rc);mountResultsPage(root,rc);break;}case'planner':root.innerHTML=renderPlanner();break;case'settings':root.innerHTML=renderSettings();break;case'profile':root.innerHTML=renderProfile();break;case'countdowns':root.innerHTML=renderCountdowns();break;case'reminders':root.innerHTML=renderReminders();mountCardAudio();break;case'history':root.innerHTML=renderHistory();break;default:if(page.startsWith('semester-'))root.innerHTML=renderSemester();else root.innerHTML=renderOverview();}bindPageActions();enhancePage();updateNavBtns();}
  function resultsCtx(){return {esc,toast,renderHeading,rerender:render,profile:state.profile,modules:()=>activeModules().map(m=>({id:m.id,name:m.name,code:m.code||'',year:m.year,semester:m.semester,credits:m.credits||'',additional:!!m.additional,nonGpa:!!m.nonGpa})),setModuleCode:(id,code)=>{const m=moduleById(id);if(m){m.code=code;save();}},goResults:()=>setPage('results'),zip:{unzipSync,strFromU8},readPdfLines:async(file)=>(await readPdfLines(await file.arrayBuffer())).lines,renderPdfPages:async(file,opts)=>renderPdfPages(await file.arrayBuffer(),opts)};}
  function renderHeading(eyebrow,title,subtitle,actions=''){return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${subtitle}</p></div><div class="heading-actions">${actions}</div></div>`;}
  function moduleCard(m,full=false){const tint=`${m.color}22`;return `<article class="${full?'module-list-card':'module-card'}" data-open-module="${m.id}" tabindex="0" role="button" style="--module-color:${m.color};--module-tint:${tint}"><div class="module-card-top"><span class="module-symbol">${iconSvg(m.icon)}</span><span class="more-dot">↗</span></div><h3>${esc(m.name)}</h3><p>${esc(m.code||'Module code not added')}</p>${full?`<div class="module-tags"><span class="tag">${yearPath(m.year,m.semester)}</span><span class="tag">Personal workspace</span></div><div class="module-card-actions"><button class="button button-quiet" data-edit-module="${m.id}" onclick="event.stopPropagation()">Edit details</button></div>`:`<div class="module-card-foot"><span>Year ${m.year} · Sem ${m.semester}</span><span>Open ↗</span></div>`}</article>`;}
  function emptyState(title,copy,button=''){return `<div class="empty-state"><div class="empty-symbol">✧</div><strong>${title}</strong><p>${copy}</p>${button}</div>`;}
  function renderOverview(){
    const pf=getPf();const modules=activeModules(),pending=pendingAssignments(),today=todayISO();
    const overdue=pending.filter(isOverdue).length;
    const dueList=pending.filter(a=>a.dueDate).sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
    const due=dueList.slice(0,4),nextDue=dueList.find(a=>a.dueDate>=today);
    const exams=state.exams.filter(e=>e.date&&e.date>=today).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,3);
    const studies=state.sessions.filter(s=>s.type==='Study'),doneS=studies.filter(s=>s.completed).length,pct=studies.length?Math.round(doneS/studies.length*100):0;
    const recentFiles=[...state.files].sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||'')).slice(0,4);
    const items=taskItems(),dueToday=items.filter(t=>t.date===today&&!t.done).length;
    const week=weekDates(),maxW=Math.max(1,...week.map(d=>studies.filter(s=>s.date===d).length));
    const chartMax=Math.max(1,...week.map(d=>studies.filter(s=>s.date===d).length));
    const bars=week.map((d,i)=>{const all=studies.filter(s=>s.date===d),dn=all.filter(s=>s.completed).length;return `<div class="bar-col ${d===today?'today':''}"><div class="bar-stack"><div class="bar-fill plan" style="height:${all.length?Math.max(6,all.length/chartMax*100):0}%;--i:${i}"></div><div class="bar-fill done" style="height:${dn?Math.max(6,dn/chartMax*100):0}%;--i:${i}"></div>${all.length?`<em>${all.length}</em>`:''}</div><span>${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'][i]}</span></div>`;}).join('');
    const yearSegs=years.map((y,i)=>({v:modules.filter(m=>m.year===i+1).length,c:yearColors[i]}));
    const chip=(m)=>`<button class="tick-chip" data-open-module="${m.id}" style="--c:${m.color}"><span class="tick-ico">${esc(m.icon||'◈')}</span><span class="tick-txt"><strong>${esc(m.name)}</strong><small>${esc(m.code||'Year '+m.year+' · Sem '+m.semester)}</small></span></button>`;
    const tick=modules.map(chip).join('');
    const kpis=[['module','Active modules',modules.length,'Across your academic years','#7d98ff'],['assignments','Pending assignments',pending.length,overdue?`<span class="neg">${overdue} overdue</span>`:'Keep your momentum going','#f3b66b'],['planner','Study sessions',studies.length,`${doneS} marked as completed`,'#4fd0c0'],['files','Academic files',state.files.length,'Stored in your workspace','#b095ff']];
    const sats=(arr,r,rev)=>arr.map((g,i)=>`<div class="sat-arm" style="--a:${Math.round(360/arr.length*i+ (rev?40:0))}deg"><span class="sat ${rev?'rev':''}" style="--c:${g[1]}">${g[0]}</span></div>`).join('');
    const wk=week.map((d,i)=>{const n=items.filter(t=>t.date===d).length,dt=new Date(d+'T00:00:00');return `<button class="wk-day spot ${d===today?'today':''}" data-week-day="${d}" style="--i:${i}"><small>${dt.toLocaleDateString('en-US',{weekday:'short'}).toUpperCase()}</small><strong>${dt.getDate()}</strong><span class="wk-n">${n?`${n} item${n>1?'s':''}`:'Free'}</span><i class="wk-dots">${[...new Set(items.filter(t=>t.date===d).map(t=>t.kind))].slice(0,3).map(k=>`<b style="background:${KIND[k].c}"></b>`).join('')}</i></button>`;}).join('');
    return `
    <section class="hero reveal" style="--i:0">
      <canvas class="hero-fx" id="heroFx"></canvas>
      <div class="hero-blob b1"></div><div class="hero-blob b2"></div><div class="hero-blob b3"></div><div class="hero-grid"></div>
      <div class="hero-copy">
        <div class="hero-eyebrow"><i class="pulse-dot"></i>YOUR ACADEMIC COMMAND CENTER</div>
        <h1 class="hero-title"><span class="hero-hello">${greeting()},</span><br><span class="grad-text">${esc(state.profile.name||'there')}</span><span class="spark">✦</span></h1>
        <p class="hero-type"><span id="typeText">Make every study session count.</span><b class="caret"></b></p>
        <div class="hero-chips"><span class="hero-chip">🎓 ${esc(state.profile.degree||'Degree')}</span><span class="hero-chip">◈ ${esc(state.profile.faculty||'Faculty')}</span><span class="hero-chip live"><i class="pulse-dot"></i>${dueToday?`${dueToday} due today`:'Nothing due today'}</span></div>
        <div class="hero-cta"><button class="button button-primary hero-btn" data-quick-add>${svgi('plus',18)} Quick add</button><button class="button button-glass hero-btn" data-page="planner">${svgi('planner',18)} Plan a study session</button></div>
      </div>
      <div class="hero-visual"><div class="hero-orbit">
        <div class="ring r1">${sats([['∑','#8fa8ff'],['</>','#6fe3e0'],['⚛','#c79bff']],0,false)}</div>
        <div class="ring r2 reverse">${sats([['Aa','#ffc98a'],['∫','#8fe3b0']],0,true)}</div>
        <div class="ring r3"></div>
        <div class="core ${state.settings.emblem?'has-img':''}" data-emblem-upload title="Click to use your own image here" role="button" tabindex="0"><i class="wave w1"></i><i class="wave w2"></i>${state.settings.emblem?`<img src="${esc(state.settings.emblem)}" alt="">`:'<span>U</span>'}</div>
        <div class="float-card f1"><small>TODAY</small><strong>${new Date().getDate()}</strong><span>${new Date().toLocaleDateString('en-US',{weekday:'long'})}</span></div>
      </div><div class="float-card f2">${heroNextHtml()}</div></div>
    </section>
    ${modules.length&&pf.ticker?`<div class="ticker reveal" style="--i:1" aria-label="Your modules"><div class="ticker-track">${tick}${tick}</div></div>`:''}
    <div class="kpi-grid">${kpis.map(([ic,l,v,foot,c],i)=>`<div class="kpi spot reveal" style="--c:${c};--i:${i+2}"><div class="kpi-top"><span>${l.toUpperCase()}</span><span class="kpi-ico">${svgi(ic,22)}</span></div><div class="kpi-val" data-count="${v}">${v}</div><div class="kpi-foot">${foot}</div><i class="kpi-line"></i></div>`).join('')}</div>
    ${pf.weekStrip?`<section class="panel spot reveal" style="--i:6"><div class="panel-head"><div><div class="panel-title">Your week ahead</div><div class="panel-subtitle">Tasks, exams and classes for the next seven days of this week</div></div><button class="text-link" data-page="calendar">Open calendar ↗</button></div><div class="week-strip">${wk}</div></section>`:''}
    ${renderCountdownPanel()}
    <div class="dashboard-grid" style="margin-top:16px">
      <section class="panel spot reveal" style="--i:7"><div class="panel-head"><div><div class="panel-title">Academic workspace</div><div class="panel-subtitle">Your module library at a glance</div></div><button class="text-link" data-page="semester-1-1">Explore modules ↗</button></div>
        <div class="progress-area"><div class="donut-wrap big">${donutSvg(yearSegs,Math.max(1,modules.length),190,20)}<div class="donut-mid"><strong data-count="${modules.length}">${modules.length}</strong><small>MODULES</small></div></div>
        <div class="progress-legend">${years.map((y,i)=>`<div class="legend-row"><span class="legend-label"><i class="legend-dot" style="background:${yearColors[i]}"></i>${y}</span><strong>${yearSegs[i].v}</strong></div>`).join('')}</div></div></section>
      <section class="panel spot reveal" style="--i:8"><div class="panel-head"><div><div class="panel-title">Study activity</div><div class="panel-subtitle">Study sessions this week</div></div><span class="tag">This week</span></div>
        <div class="bar-chart2">${bars}</div><div class="chart-legend"><span><i></i>Completed sessions</span><span><i class="plan"></i>Planned</span></div></section>
    </div>
    <div class="two-panels">
      <section class="panel spot reveal" style="--i:9"><div class="panel-head"><div><div class="panel-title">Upcoming deadlines</div><div class="panel-subtitle">Keep an eye on what is coming up</div></div><button class="text-link" data-page="assignments">View all ↗</button></div>${due.length?`<div class="stack-list">${due.map(a=>`<div class="list-row"><div class="list-icon">${svgi('assignments',18)}</div><div class="list-main"><strong>${esc(a.title)}</strong><small>${esc(moduleName(a.moduleId))}</small></div><div class="list-trailing">${isOverdue(a)?'<span class="neg">Overdue · </span>':''}${fmtDate(a.dueDate,{day:'numeric',month:'short'})}</div></div>`).join('')}</div>`:emptyState('No upcoming deadlines','Your assignment deadlines will appear here once you add them.',`<button class="button button-secondary" data-add="assignment">＋ Add assignment</button>`)}</section>
      <section class="panel spot reveal" style="--i:10"><div class="panel-head"><div><div class="panel-title">Upcoming examinations</div><div class="panel-subtitle">Your next assessment dates</div></div><button class="text-link" data-page="exams">View all ↗</button></div>${exams.length?`<div class="stack-list">${exams.map(e=>`<div class="list-row"><div class="list-icon" style="color:var(--warn);background:#d9a96d18">${svgi('exams',18)}</div><div class="list-main"><strong>${esc(e.name)}</strong><small>${esc(moduleName(e.moduleId))}</small></div><div class="list-trailing">${fmtDate(e.date,{day:'numeric',month:'short'})}</div></div>`).join('')}</div>`:emptyState('No exams scheduled','Add an exam when your assessment timetable is available.',`<button class="button button-secondary" data-add="exam">＋ Add exam</button>`)}</section>
    </div>
    <section class="section-block reveal" style="--i:11"><div class="section-heading"><div><h2>Your modules</h2><p>Jump back into your learning spaces.</p></div><button class="text-link" data-page="semester-1-1">All modules ↗</button></div><div class="quick-modules">${modules.slice(0,6).map(m=>moduleCard(m).replace('class="module-card"','class="module-card spot"')).join('')||emptyState('No modules yet','Add your first module to start organizing your academic work.',`<button class="button button-primary" data-add="module">＋ Add module</button>`)}</div></section>
    <div class="two-panels section-block">
      <section class="panel spot reveal" style="--i:12"><div class="panel-head"><div><div class="panel-title">Recently added files</div><div class="panel-subtitle">Your latest academic resources</div></div><button class="text-link" data-page="files">Open files ↗</button></div>${recentFiles.length?`<div class="stack-list">${recentFiles.map(f=>`<div class="list-row" style="cursor:pointer" data-preview-file="${f.id}"><div class="list-icon">${fileExt(f.name)}</div><div class="list-main"><strong>${esc(f.name)}</strong><small>${esc(moduleName(f.moduleId))} · ${fmtDate((f.createdAt||'').slice(0,10))}</small></div></div>`).join('')}</div>`:emptyState('Your library is ready','Upload lecture slides, PDFs and useful resources here.',`<button class="button button-secondary" data-add="file">＋ Upload file</button>`)}</section>
      <section class="panel spot reveal" style="--i:13"><div class="panel-head"><div><div class="panel-title">Study goals</div><div class="panel-subtitle">A simple view of your study-session progress</div></div><span class="tag">${pct}% complete</span></div><div class="goal"><div class="goal-top"><span>Completed study sessions</span><strong>${doneS} / ${studies.length}</strong></div><div class="goal-bar"><span style="--w:${pct}%"></span></div><p>Create study sessions in your planner and mark them complete to build your progress history.</p><button class="text-link" style="padding-left:0" data-page="planner">Open study planner ↗</button></div></section>
    </div>`;}
  function renderSemester(){const [,y,s]=page.split('-').map((v,i)=>i?Number(v):v);const mods=activeModules().filter(m=>m.year===y&&m.semester===s);const actions=`<button class="button button-secondary" data-add-module="${y}-${s}">＋ Add module</button>`;return `${renderHeading('ACADEMIC LIBRARY',`${years[y-1]} · Semester ${s}`,`${mods.length} module${mods.length===1?'':'s'} in this semester. Your dedicated spaces start here.`,actions)}${mods.length?`<div class="filter-row"><input class="filter-input" id="moduleFilter" placeholder="⌕  Find a module..."><span class="tag">${mods.length} modules</span><span class="tag">Personal workspace</span></div><div class="page-grid" id="moduleGrid">${mods.map(m=>moduleCard(m,true)).join('')}</div>`:`<div class="empty-card"><div><div class="empty-symbol">✦</div><h3>A fresh semester, ready for you</h3><p>No modules have been added to ${years[y-1]} · Semester ${s} yet. Add your modules when you're ready.</p><button class="button button-primary" data-add-module="${y}-${s}">＋ Add your first module</button></div></div>`}`;}
  function renderModule(){const m=moduleById(currentModuleId);if(!m)return `<div class="empty-card"><div><h3>Module not found</h3><button class="button button-secondary" data-page="overview">Back to overview</button></div></div>`;const relatedAssignments=state.assignments.filter(a=>a.moduleId===m.id),relatedNotes=state.notes.filter(n=>n.moduleId===m.id),relatedFiles=state.files.filter(f=>f.moduleId===m.id),relatedSessions=state.sessions.filter(s=>s.moduleId===m.id);const tabs=['Overview','Lessons','Countdowns','Lecture Notes','Lecture Materials','Tutorials','Assignments','Practicals','Past Papers','Resources','Exam'];return `<div class="workspace-header"><div class="workspace-icon" style="color:${m.color};background:${m.color}20">${iconSvg(m.icon)}</div><div><div class="eyebrow" style="margin:0 0 4px">${yearPath(m.year,m.semester).toUpperCase()}</div><h1>${esc(m.name)}</h1><p>${esc(m.code||'Module code not added')} · ${esc(m.description||'Your dedicated module workspace')}</p></div><div class="workspace-actions"><button class="button button-secondary" data-edit-module="${m.id}">Edit module</button><button class="button button-primary" data-add="assignment" data-module-id="${m.id}">＋ Add task</button></div></div><div class="tabs">${tabs.map(t=>`<button class="tab-btn ${moduleTab===t?'active':''}" data-module-tab="${t}">${t}</button>`).join('')}</div><div class="tab-content">${renderModuleTab(m,relatedAssignments,relatedNotes,relatedFiles,relatedSessions)}</div>`;}
  function renderModuleTab(m,as,ns,fs,ss){if(moduleTab==='Exam')return renderModuleExam(resultsCtx(),m);if(moduleTab==='Lessons'){lessonModule=m.id;lessonYear=String(m.year);lessonSemester=String(m.semester);return renderLessons();}if(moduleTab==='Countdowns')return renderModuleCountdowns(m);if(moduleTab==='Overview')return `<div class="workspace-overview-grid"><section class="panel"><div class="panel-head"><div><div class="panel-title">Module overview</div><div class="panel-subtitle">A quick snapshot of this learning space</div></div><span class="status-pill">ACTIVE</span></div><div class="detail-grid"><div class="detail-tile"><small>ASSIGNMENTS</small><strong>${as.length}</strong></div><div class="detail-tile"><small>NOTES</small><strong>${ns.length}</strong></div><div class="detail-tile"><small>RESOURCES</small><strong>${fs.length}</strong></div></div><div style="margin-top:16px;color:var(--soft);font-size:13.4px;line-height:1.7">${esc(m.description||'Add a short description to remember what this module covers.')} </div><div class="section-heading" style="margin-top:19px"><div><h2 style="font-size:14.6px">Recent assignments</h2></div><button class="text-link" data-module-tab="Assignments">View all ↗</button></div>${as.length?`<div class="stack-list">${as.slice(0,4).map(a=>`<div class="list-row"><div class="list-icon">▤</div><div class="list-main"><strong>${esc(a.title)}</strong><small>${fmtDate(a.dueDate)} · ${esc(a.status)}</small></div><span class="status-pill ${statusClass(a.status)}">${esc(a.status)}</span></div>`).join('')}</div>`:emptyState('No assignments yet','Add module assignments to keep deadlines in one place.')}</section><section class="panel"><div class="panel-head"><div><div class="panel-title">Workspace shortcuts</div><div class="panel-subtitle">Add something to this module</div></div></div><div class="stack-list">${[['Lecture Notes','Create a topic note','Lecture Notes','▧'],['Lecture Materials','Upload slides or PDFs','Lecture Materials','▱'],['Tutorials','Add tutorial sheets','Tutorials','▤'],['Practicals','Track lab work','Practicals','⌘'],['Past Papers','Store exam papers','Past Papers','◎'],['Resources','Save a useful link','Resources','↗']].map(([t,d,tab,ic])=>`<button class="list-row" style="width:100%;border:0;background:none;text-align:left;color:inherit" data-module-tab="${tab}"><span class="list-icon">${ic}</span><span class="list-main"><strong>${t}</strong><small>${d}</small></span><span class="list-trailing">↗</span></button>`).join('')}</div></section></div>`;
    if(moduleTab==='Lecture Notes')return renderModuleNotes(m,ns);
    if(['Lecture Materials','Tutorials','Practicals','Past Papers','Resources'].includes(moduleTab))return renderModuleFiles(m,fs,moduleTab);
    if(moduleTab==='Assignments')return `<div class="panel"><div class="panel-head"><div><div class="panel-title">${moduleTab}</div><div class="panel-subtitle">Tasks and deadlines for ${esc(m.name)}</div></div><button class="button button-primary" data-add="assignment" data-module-id="${m.id}">＋ Add assignment</button></div>${as.length?assignmentTable(as):emptyState('No assignments in this module','Create an assignment to begin tracking your work.',`<button class="button button-secondary" data-add="assignment" data-module-id="${m.id}">＋ Add assignment</button>`)}</div>`;
    return emptyState('Workspace section','This section is ready for your academic materials.');}
  function renderModuleNotes(m,ns){return `<div class="panel"><div class="panel-head"><div><div class="panel-title">Lecture notes</div><div class="panel-subtitle">Your ideas, summaries and revision notes</div></div><button class="button button-primary" data-add="note" data-module-id="${m.id}">＋ New note</button></div>${ns.length?`<div class="page-grid">${ns.map(n=>`<article class="module-list-card"><div class="panel-head"><span class="tag">${esc(n.topic||'General')}</span><button class="tiny-icon" data-edit-note="${n.id}">•••</button></div><h3>${esc(n.title)}</h3><p style="white-space:pre-wrap;max-height:65px;overflow:hidden">${esc(n.content||'No content yet')}</p><div class="module-tags"><span class="tag">${n.pinned?'✦ Pinned':'Note'}</span><span class="tag">${fmtDate((n.updatedAt||n.createdAt||'').slice(0,10))}</span></div><div class="module-card-actions"><button class="button button-quiet" data-edit-note="${n.id}">Open / edit</button></div></article>`).join('')}</div>`:emptyState('No notes yet','Create your first lecture or topic note.',`<button class="button button-secondary" data-add="note" data-module-id="${m.id}">＋ Create note</button>`)}</div>`;}
  const PAPER_TYPES=['Question Papers','Answer Sheets'];
  const paperTypeOf=f=>PAPER_TYPES.includes(f.paperType)?f.paperType:'Question Papers';
  const moduleFilesFor=(moduleId,category,paperType)=>state.files.filter(f=>f.moduleId===moduleId&&f.category===category&&(category!=='Past Papers'||paperTypeOf(f)===paperType));
  function renderModuleFiles(m,fs,category){
    const isPaper=category==='Past Papers';
    const items=fs.filter(f=>f.category===category&&(!isPaper||paperTypeOf(f)===pastPaperTab));
    const pt=isPaper?` data-paper-type="${esc(pastPaperTab)}"`:'';
    const single=category==='Resources'?'resource':isPaper?(pastPaperTab==='Answer Sheets'?'answer sheet':'question paper'):'file';
    const addButtons=category==='Resources'?`<button class="button button-secondary" data-add="resourceLink" data-module-id="${m.id}">＋ Add link</button><button class="button button-primary" data-upload-category="${category}" data-module-id="${m.id}">↑ Upload file</button>`:`<button class="button button-primary" data-upload-category="${category}" data-module-id="${m.id}"${pt}>＋ Add ${isPaper?single:'file'}</button>`;
    const clearBtn=items.length?`<button class="button button-quiet clear-files-btn" data-clear-files="${esc(category)}" data-module-id="${m.id}"${pt} title="Remove every ${isPaper?esc(pastPaperTab.toLowerCase()):'item'} in this tab">Clear all files</button>`:'';
    const subtabs=isPaper?`<div class="pp-tabs"><div class="seg">${PAPER_TYPES.map(t=>`<button type="button" class="${pastPaperTab===t?'on':''}" data-paper-tab="${t}">${t} <small>${fs.filter(f=>f.category==='Past Papers'&&paperTypeOf(f)===t).length}</small></button>`).join('')}</div></div>`:'';
    const emptyTitle=isPaper?`No ${pastPaperTab.toLowerCase()} yet`:`No ${category.toLowerCase()} yet`;
    return `<div class="panel"><div class="panel-head"><div><div class="panel-title">${category}</div><div class="panel-subtitle">${isPaper?`${pastPaperTab} for ${esc(m.name)}`:`Materials connected to ${esc(m.name)}`}</div></div><div style="display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end">${clearBtn}${addButtons}</div></div>${subtabs}${items.length?`<div class="file-grid">${items.map(f=>fileTile(f)).join('')}</div>`:emptyState(emptyTitle,isPaper?`Add ${pastPaperTab.toLowerCase()} here — they are kept separate from ${pastPaperTab==='Answer Sheets'?'question papers':'answer sheets'}.`:`Add materials here to keep this module organized.`,`<button class="button button-secondary" data-upload-category="${category}" data-module-id="${m.id}"${pt}>＋ Add ${single}</button>`)}</div>`;}
  function fileExt(name=''){const p=name.split('.');return (p.length>1?p.pop():'FILE').slice(0,4).toUpperCase();}
  function fileTile(f){return `<div class="file-tile"><div class="file-type">${fileExt(f.name).slice(0,3)}</div><div style="min-width:0;flex:1;cursor:pointer" data-preview-file="${f.id}"><strong title="${esc(f.name)}">${esc(f.name)}</strong><small>${esc(f.category==='Past Papers'?`Past Papers · ${paperTypeOf(f)}`:(f.category||'Resource'))} · ${esc(moduleName(f.moduleId))} · ${fmtBytes(f.size||0)}</small></div><button title="Preview / open" data-preview-file="${f.id}">◉</button><button title="Download" data-download-file="${f.id}">↓</button><button title="More" data-edit-file="${f.id}">•••</button></div>`;}
  function fmtBytes(n){if(!n)return'0 KB';if(n<1024*1024)return`${Math.max(1,Math.round(n/1024))} KB`;return`${(n/1024/1024).toFixed(1)} MB`;}
  function assignmentTable(items){return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Assignment</th><th>Module</th><th>Due date</th><th>Priority</th><th>Status</th><th></th></tr></thead><tbody>${items.map(a=>`<tr><td><strong>${esc(a.title)}</strong>${attachmentChips(a)}${a.attachmentUrl?`<div style="font-size:11px;margin-top:2px"><a href="${esc(a.attachmentUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent-ink)">Open attachment ↗</a></div>`:''}${a.description?`<div style="color:var(--soft);font-size:11px;margin-top:2px">${esc(a.description.slice(0,55))}</div>`:''}</td><td>${esc(moduleName(a.moduleId))}</td><td>${fmtDate(a.dueDate)}</td><td><span class="priority-dot ${a.priority==='High'?'high':a.priority==='Low'?'low':''}"></span>${esc(a.priority||'Medium')}</td><td><span class="status-pill ${isOverdue(a)?'red':statusClass(a.status)}">${isOverdue(a)?'Overdue':esc(a.status)}</span></td><td><div class="row-actions"><button title="Edit" data-edit-assignment="${a.id}">✎</button><button title="Delete" data-delete="assignment:${a.id}">×</button></div></td></tr>`).join('')}</tbody></table></div>`;}
  function renderAssignments(){let items=[...state.assignments];if(assignmentFilter==='Pending')items=items.filter(a=>!['Completed','Submitted'].includes(a.status));else if(assignmentFilter==='In Progress')items=items.filter(a=>a.status==='In Progress');else if(assignmentFilter==='Completed')items=items.filter(a=>['Completed','Submitted'].includes(a.status));else if(assignmentFilter==='Overdue')items=items.filter(isOverdue);items=scoped('assignments',items);items.sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999'));return `${renderHeading('STAY ON TOP OF YOUR WORK','Assignments','Every task, milestone and due date — all in one place.',`<button class="button button-primary" data-add="assignment"${scopeModule('assignments')}>＋ New assignment</button>`)}<div class="filter-row"><input id="assignmentSearch" class="filter-input" value="${esc(listQuery.assignments)}" placeholder="⌕  Search assignments...">${scopeSelect('assignments')}${['All','Pending','In Progress','Completed','Overdue'].map(f=>`<button class="filter-chip ${assignmentFilter===f?'active':''}" data-assignment-filter="${f}">${f}</button>`).join('')}</div><div class="panel">${items.length?assignmentTable(items):emptyState('Nothing on this list','Assignments you add will appear here.','<button class="button button-secondary" data-add="assignment">＋ Add assignment</button>')}</div>`;}
  function renderNotes(){const items=scoped('notes',state.notes).filter(n=>`${n.title} ${n.content} ${n.topic}`.toLowerCase().includes(noteQuery.toLowerCase())).sort((a,b)=>Number(b.pinned)-Number(a.pinned)||(b.updatedAt||'').localeCompare(a.updatedAt||''));return `${renderHeading('YOUR KNOWLEDGE LIBRARY','My Notes','Capture explanations, formulas, lecture summaries and ideas.',`<button class="button button-primary" data-add="note"${scopeModule('notes')}>＋ New note</button>`)}<div class="filter-row"><input id="notesSearch" class="filter-input" value="${esc(noteQuery)}" placeholder="⌕  Search your notes...">${scopeSelect('notes')}<span class="tag">${items.length} of ${state.notes.length} notes</span></div>${items.length?`<div class="page-grid">${items.map(n=>`<article class="module-list-card"><div class="panel-head"><span class="tag">${esc(n.topic||'General')}</span><button class="tiny-icon" data-edit-note="${n.id}">•••</button></div><h3>${esc(n.title)}</h3><p style="white-space:pre-wrap;max-height:70px;overflow:hidden">${esc(n.content||'No content yet')}</p><div class="module-tags"><span class="tag">${n.pinned?'✦ Pinned':'Note'}</span><span class="tag">${esc(moduleName(n.moduleId))}</span></div><div class="module-card-actions"><button class="button button-quiet" data-edit-note="${n.id}">Open / edit</button></div></article>`).join('')}</div>`:`<div class="empty-card"><div><div class="empty-symbol">▧</div><h3>${noteQuery||scopes.notes?'No notes match this filter':'Your notes space is ready'}</h3><p>Create notes and connect them to modules. Pin the ones you want to revisit.</p><button class="button button-primary" data-add="note">＋ Create your first note</button></div></div>`}`;}
  function renderFiles(){const items=scoped('files',state.files.filter(f=>fileFilter==='All'||f.category===fileFilter)).sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));return `${renderHeading('YOUR ACADEMIC LIBRARY','Resources & Files','One organized home for slides, PDFs, code, tutorials and useful links.',`<button class="button button-primary" data-add="file"${scopeModule('files')}>＋ Upload files</button>`)}<div class="filter-row"><input id="filesSearch" class="filter-input" value="${esc(listQuery.files)}" placeholder="⌕  Search files...">${scopeSelect('files')}${['All','Lecture Materials','Tutorials','Practicals','Past Papers','Resources'].map(f=>`<button class="filter-chip ${fileFilter===f?'active':''}" data-file-filter="${f}">${f}</button>`).join('')}</div><div class="panel"><div class="panel-head"><div><div class="panel-title">Your files</div><div class="panel-subtitle">${items.length} item${items.length===1?'':'s'} in this view · files are stored locally in this browser</div></div><span class="tag">${state.files.length} total</span></div>${items.length?`<div class="file-grid">${items.map(fileTile).join('')}</div>`:emptyState('No files here yet','Upload academic materials to start building your library.',`<button class="button button-secondary" data-add="file">＋ Upload a file</button>`)}</div>`;}
  // ---------- Calendar and timetable: both are live views over the saved items (see calendar-rules.js)
  let ttDate=todayISO(),ttView='Week';
  const calHidden=new Set();
  const calEntries=(from,to)=>calendarEntries(state,from,to).filter(e=>!calHidden.has(e.type));
  const calTime=e=>e.start?`${e.start}${e.end?` – ${e.end}`:''}`:'All day';
  const calChips=()=>`<div class="cal-key" role="group" aria-label="Show or hide categories">${Object.entries(CAL_TYPES).map(([k,t])=>`<button type="button" class="cal-chip ${calHidden.has(k)?'off':''}" style="--c:${t.color}" data-cal-type="${k}" aria-pressed="${!calHidden.has(k)}"><i></i>${t.label}</button>`).join('')}</div>`;
  const calBlock=e=>`<button type="button" class="cal-block ${e.done?'done':''}" style="--c:${CAL_TYPES[e.type].color}" data-cal-open="${e.type}:${e.id}" title="${esc(`${CAL_TYPES[e.type].label}: ${e.title} · ${calTime(e)}`)}"><strong>${esc(e.title)}</strong>${e.start?`<small>${esc(calTime(e))}</small>`:''}</button>`;
  function renderTimetable(){
    const days=ttView==='Week'?weekDates(ttDate):[ttDate],entries=calEntries(days[0],days[days.length-1]),today=todayISO();
    const cell=(date,test)=>`<div class="week-cell">${entries.filter(e=>e.date===date&&test(e)).map(calBlock).join('')}</div>`;
    const head=days.map(d=>`<button type="button" class="week-cell tg-head ${d===today?'today':''}" data-wk-day="${d}">${fmtDate(d,{weekday:'short'})}<b>${Number(d.slice(8))}</b></button>`).join('');
    const rows=hourRows(entries).map(h=>`<div class="week-cell time">${h}:00</div>${days.map(d=>cell(d,e=>e.start.slice(0,2)===h)).join('')}`).join('');
    const title=ttView==='Week'?`${fmtDate(days[0])} – ${fmtDate(days[6])}`:fmtDate(ttDate,{weekday:'long',day:'numeric',month:'long',year:'numeric'});
    return `${renderHeading('PLAN YOUR WEEK','Timetable','Classes, exams, study sessions, deadlines and reminders in one view.',`<button class="button button-primary" data-add="event">＋ Add timetable item</button>`)}<div class="panel"><div class="study-toolbar"><div class="schedule-nav"><button class="icon-btn" data-wk-move="-1" aria-label="Previous ${ttView.toLowerCase()}">‹</button><strong>${title}</strong><button class="icon-btn" data-wk-move="1" aria-label="Next ${ttView.toLowerCase()}">›</button>${studyButton('Today','data-wk-today')}</div><div class="seg">${['Day','Week'].map(v=>`<button class="${ttView===v?'on':''}" data-wk-view="${v}">${v}</button>`).join('')}</div></div>${calChips()}<div class="tg-wrap"><div class="tg ${ttView==='Day'?'one':''}" style="--days:${days.length}"><div class="week-cell tg-head">TIME</div>${head}<div class="week-cell time">All day</div>${days.map(d=>cell(d,e=>!e.start)).join('')}${rows}</div></div></div><div class="panel" style="margin-top:13px"><div class="panel-head"><div><div class="panel-title">Upcoming timetable items</div><div class="panel-subtitle">Your scheduled classes and personal sessions</div></div></div>${state.events.length?`<div class="stack-list">${[...state.events].sort((a,b)=>(a.date+a.startTime).localeCompare(b.date+b.startTime)).map(e=>`<div class="list-row"><div class="list-icon">${e.type==='Lecture'?'▣':e.type==='Laboratory'?'⌘':'◷'}</div><div class="list-main"><strong>${esc(e.title)}</strong><small>${esc(moduleName(e.moduleId))} · ${fmtDate(e.date)} · ${esc(e.location||'Location not set')}</small></div><span class="list-trailing">${esc(e.startTime||'')} – ${esc(e.endTime||'')}</span><button class="tiny-icon" data-edit-event="${e.id}">✎</button></div>`).join('')}</div>`:emptyState('Your timetable is open','Add your lecture and practical times when you have them.',`<button class="button button-secondary" data-add="event">＋ Add timetable item</button>`)}</div>`;
  }
  function renderCalendar(){
    const y=selectedMonth.getFullYear(),mo=selectedMonth.getMonth(),offset=(new Date(y,mo,1).getDay()+6)%7,total=Math.ceil((offset+new Date(y,mo+1,0).getDate())/7)*7;
    const dates=Array.from({length:total},(_,i)=>isoOf(new Date(y,mo,1-offset+i)));
    const byDate={};for(const e of calEntries(dates[0],dates[total-1]))(byDate[e.date]||=[]).push(e);
    const cells=dates.map(iso=>{const list=byDate[iso]||[],types=[...new Set(list.filter(e=>!e.done).map(e=>e.type))];return `<button class="calendar-day ${Number(iso.slice(5,7))-1!==mo?'muted':''} ${iso===todayISO()?'today':''} ${iso===selectedCalendarDate?'selected':''}" data-calendar-date="${iso}" aria-label="${fmtDate(iso)}, ${list.length} items">${Number(iso.slice(8))}${list.length?`<span class="cal-count">${list.length}</span>`:''}${types.length?`<span class="cal-dots">${types.map(t=>`<i style="--c:${CAL_TYPES[t].color}"></i>`).join('')}</span>`:''}</button>`;}).join('');
    const picked=calEntries(selectedCalendarDate,selectedCalendarDate);
    const agenda=picked.map(e=>`<button type="button" class="cal-row ${e.done?'done':''}" style="--c:${CAL_TYPES[e.type].color}" data-cal-open="${e.type}:${e.id}"><small>${esc(calTime(e))}</small><strong>${esc(e.title)}</strong><small>${CAL_TYPES[e.type].label}${e.moduleId?` · ${esc(moduleName(e.moduleId))}`:''}</small></button>`).join('');
    return `${renderHeading('DATES THAT MATTER','Calendar','See your deadlines, examinations, classes and study sessions together.',`<button class="button button-primary" data-add="event">＋ Add event</button>`)}${calChips()}<div class="calendar-layout"><section class="calendar-panel"><div class="panel-head"><button class="icon-btn" id="prevMonth" aria-label="Previous month">‹</button><div class="panel-title">${selectedMonth.toLocaleDateString('en-US',{month:'long',year:'numeric'})}</div><button class="icon-btn" id="nextMonth" aria-label="Next month">›</button></div><div class="calendar-grid">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>`<div class="calendar-day-name">${d}</div>`).join('')}${cells}</div></section><aside class="calendar-side"><section class="panel"><div class="panel-title">${fmtDate(selectedCalendarDate,{weekday:'long',day:'numeric',month:'long'})}</div><div class="panel-subtitle" style="margin-bottom:12px">Selected day</div>${agenda?`<div class="cal-list">${agenda}</div>`:emptyState('Nothing scheduled','There are no recorded items on this date.')}<div class="cal-actions">${studyButton('Day view',`data-wk-open="${selectedCalendarDate}"`)}${studyButton('＋ Add',`data-cal-add="${selectedCalendarDate}"`)}</div></section></aside></div>`;
  }
  function bindCalendar(){
    $$('[data-cal-open]').forEach(b=>b.onclick=()=>{const [type,id]=b.dataset.calOpen.split(':');if(type==='reminder')openAlarmForm(id);else openForm(type,id);});
    $$('[data-cal-type]').forEach(b=>b.onclick=()=>{const k=b.dataset.calType;if(!calHidden.delete(k))calHidden.add(k);render();});
    $$('[data-cal-add]').forEach(b=>b.onclick=()=>openForm('event',null,{date:b.dataset.calAdd}));
    $$('[data-wk-open]').forEach(b=>b.onclick=()=>{ttDate=b.dataset.wkOpen;ttView='Day';setPage('timetable');});
    $$('[data-wk-day]').forEach(b=>b.onclick=()=>{ttDate=b.dataset.wkDay;ttView='Day';render();});
    $$('[data-wk-view]').forEach(b=>b.onclick=()=>{ttView=b.dataset.wkView;render();});
    $$('[data-wk-move]').forEach(b=>b.onclick=()=>{const d=new Date(ttDate+'T12:00:00');d.setDate(d.getDate()+Number(b.dataset.wkMove)*(ttView==='Week'?7:1));ttDate=isoOf(d);render();});
    if($('[data-wk-today]'))$('[data-wk-today]').onclick=()=>{ttDate=todayISO();render();};
  }
  function renderExamResults(){const items=scoped('exams',state.exams).sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999'));return `<div class="filter-row">${scopeSelect('exams')}</div><div class="metrics-grid" style="grid-template-columns:repeat(3,1fr)"><div class="metric-card"><div class="metric-top">RECORDED EXAMS</div><div class="metric-value">${items.length}</div><div class="metric-foot">Examinations you have added</div></div><div class="metric-card"><div class="metric-top">RESULTS ENTERED</div><div class="metric-value">${items.filter(e=>e.status==='Released').length}</div><div class="metric-foot">Only saved results are counted</div></div><div class="metric-card"><div class="metric-top">WEIGHTED GPA</div><div class="metric-value">${calculateGPA()?.value.toFixed(2)||'—'}</div><div class="metric-foot">${calculateGPA()?`${calculateGPA().count} result records · ${calculateGPA().credits} credits`:'Configure grade points and credits first'}</div></div></div><div class="panel"><div class="panel-head"><div><div class="panel-title">Examination records</div><div class="panel-subtitle">No marks or grades are assumed.</div></div></div>${items.length?`<div class="table-wrap"><table class="data-table"><thead><tr><th>Examination</th><th>Module</th><th>Date</th><th>Marks</th><th>Grade</th><th>Status</th><th></th></tr></thead><tbody>${items.map(e=>`<tr><td><strong>${esc(e.name)}</strong>${e.source==='timetable'?' <span class="tag ok">Timetable</span>':''}</td><td>${esc(moduleName(e.moduleId))}</td><td>${fmtDate(e.date)}${e.time?` · ${esc(e.time)}`:''}</td><td>${e.marks===undefined||e.marks===''?'—':esc(e.marks)}</td><td>${esc(e.grade||'—')}</td><td><span class="status-pill ${e.status==='Released'?'green':'gray'}">${esc(e.status||'Scheduled')}</span></td><td><div class="row-actions"><button data-edit-exam="${e.id}">✎</button><button data-delete="exam:${e.id}">×</button></div></td></tr>`).join('')}</tbody></table></div>`:emptyState('No exam records yet','Add an upcoming examination or enter results when they are released.',`<button class="button button-secondary" data-add="exam">＋ Add examination</button>`)}</div><p style="font-size:12.2px;color:var(--soft);margin-top:12px">GPA calculations are intentionally not enabled until you configure your university grading scale and the relevant module credits.</p>`;}
  function renderPlanner(){return renderStudyPlanner();}


  function bindPageActions(){
    // PERFORMANCE FIX: navigation buttons ([data-page]) are handled by ONE delegated listener
    // (see "Navigation click handler" near the end of this file). They used to be re-bound here
    // on every render, and the sidebar buttons never get re-created, so the handlers stacked up:
    // after N page switches one click ran N renders, which is what made the app slower and slower.
    $$('[data-quick-add]').forEach(b=>b.onclick=openQuickAdd);
    $$('[data-week-day]').forEach(b=>b.onclick=()=>{selectedCalendarDate=b.dataset.weekDay;selectedMonth=new Date(selectedCalendarDate+'T00:00:00');setPage('calendar');});
    $$('[data-open-module]:not(#academicTree [data-open-module])').forEach(b=>{b.addEventListener('click',e=>{if(e.target.closest('[data-edit-module]'))return;navigateModule(b.dataset.openModule);});b.addEventListener('keydown',e=>{if(e.key==='Enter')navigateModule(b.dataset.openModule);});});
    $$('[data-add-module]:not(#academicTree [data-add-module])').forEach(b=>b.onclick=()=>{const [y,s]=b.dataset.addModule.split('-');openForm('module',null,{year:Number(y),semester:Number(s)});});
    $$('[data-add]').forEach(b=>b.onclick=()=>openForm(b.dataset.add,null,{moduleId:b.dataset.moduleId!==undefined?b.dataset.moduleId:(b.dataset.add==='countdown'?'':currentModuleId)}));
    $$('[data-edit-module]').forEach(b=>b.onclick=e=>{e.stopPropagation();openForm('module',b.dataset.editModule);});
    $$('[data-unarchive-module]').forEach(b=>b.onclick=()=>{const m=moduleById(b.dataset.unarchiveModule);if(m){m.archived=false;save();render();toast('Module restored');}});
    $$('[data-edit-assignment]').forEach(b=>b.onclick=()=>openForm('assignment',b.dataset.editAssignment));
    $$('[data-edit-note]').forEach(b=>b.onclick=()=>openForm('note',b.dataset.editNote));
    $$('[data-cd-edit]').forEach(b=>b.onclick=()=>{const [k,id]=b.dataset.cdEdit.split(':');openForm(k,id);});
    $$('[data-cd-done]').forEach(b=>b.onclick=()=>{const a=state.assignments.find(x=>x.id===b.dataset.cdDone);if(a){a.status='Completed';save();render();toast('Assignment marked as done');}});
    $$('[data-cd-filter]').forEach(b=>b.onclick=()=>{cdFilter=b.dataset.cdFilter;render();});
    $$('[data-edit-exam]').forEach(b=>b.onclick=()=>openForm('exam',b.dataset.editExam));
    $$('[data-edit-event]').forEach(b=>b.onclick=()=>openForm('event',b.dataset.editEvent));
    $$('[data-edit-session]').forEach(b=>b.onclick=()=>openForm('study',b.dataset.editSession));
    $$('[data-toggle-session]').forEach(b=>b.onclick=()=>{const s=state.sessions.find(x=>x.id===b.dataset.toggleSession);if(s){s.completed=!s.completed;save();render();if(s.completed)notifyActivity('planner','Study session completed',actClip(s.title),{key:'sess-done:'+s.id});}});
    $$('[data-edit-file]').forEach(b=>b.onclick=()=>openFileMenu(b.dataset.editFile));
    $$('[data-download-file]').forEach(b=>b.onclick=()=>downloadFile(b.dataset.downloadFile));
    $$('[data-preview-file]').forEach(b=>b.onclick=()=>previewFile(b.dataset.previewFile));
    $$('[data-delete]').forEach(b=>b.onclick=()=>confirmDelete(b.dataset.delete));
    $$('[data-module-tab]').forEach(b=>b.onclick=()=>{moduleTab=b.dataset.moduleTab;render();});
    $$('[data-assignment-filter]').forEach(b=>b.onclick=()=>{assignmentFilter=b.dataset.assignmentFilter;render();});
    $$('[data-file-filter]').forEach(b=>b.onclick=()=>{fileFilter=b.dataset.fileFilter;render();});
    $$('[data-upload-category]').forEach(b=>b.onclick=()=>chooseFiles(b.dataset.uploadCategory,b.dataset.moduleId,b.dataset.paperType||null));
    const mf=$('#moduleFilter');if(mf)mf.oninput=()=>{$$('#moduleGrid .module-list-card').forEach(el=>el.style.display=el.textContent.toLowerCase().includes(mf.value.toLowerCase())?'':'none');};
    for(const [input,key,rows] of [['#assignmentSearch','assignments','.data-table tbody tr'],['#filesSearch','files','.file-tile']]){const box=$(input);if(!box)continue;const apply=()=>{listQuery[key]=box.value;const q=box.value.toLowerCase();$$(rows).forEach(el=>el.style.display=el.textContent.toLowerCase().includes(q)?'':'none');};box.oninput=apply;if(box.value)apply();}
    $$('[data-scope]').forEach(el=>el.onchange=()=>{scopes[el.dataset.scope]=el.value;render();});
    const ns=$('#notesSearch');if(ns)ns.oninput=()=>{noteQuery=ns.value;const pos=ns.selectionStart;const html=renderNotes();$('#pageContent').innerHTML=html;bindPageActions();const n=$('#notesSearch');n.focus();n.setSelectionRange(pos,pos);};
    if($('#prevMonth'))$('#prevMonth').onclick=()=>{selectedMonth=new Date(selectedMonth.getFullYear(),selectedMonth.getMonth()-1,1);render();};
    if($('#nextMonth'))$('#nextMonth').onclick=()=>{selectedMonth=new Date(selectedMonth.getFullYear(),selectedMonth.getMonth()+1,1);render();};
    bindCalendar();
    $$('[data-calendar-date]').forEach(b=>b.onclick=()=>{selectedCalendarDate=b.dataset.calendarDate;render();});
    if($('#profileForm'))$('#profileForm').onsubmit=e=>{e.preventDefault();const fd=new FormData(e.currentTarget);state.profile={...state.profile,...Object.fromEntries(fd.entries())};save();render();notifyActivity('profile','Profile saved',actClip(state.profile.name),{key:'profile-save'});};
    $$('[data-theme]').forEach(b=>b.onclick=()=>setTheme(b.dataset.theme));
    if($('#exportData'))$('#exportData').onclick=()=>exportData();bindDrive();bindAuto();syncGlue&&syncGlue.bind();
    if($('#importData'))$('#importData').onclick=()=>$('#importInput').click();
    if($('#importInput'))$('#importInput').onchange=importData;
    if($('#saveGradeScale'))$('#saveGradeScale').onclick=()=>{const raw=$('#gradeScaleInput').value.trim();const next={};if(raw){for(const part of raw.split(',')){const [grade,points]=part.split('=').map(x=>x.trim());if(!grade||points===undefined||!Number.isFinite(Number(points))||Number(points)<0){toast('Use entries like A=4.0, B+=3.3.','error');return;}next[grade]=Number(points);}}state.settings.gradeScale=next;save();render();notifyActivity('settings','Grading scale saved','',{key:'grade-scale'});};
  }
  function setTheme(theme){state.settings.theme=theme;state.settings.appearance={...getAp(),mode:theme};applyAppearance();save();notifyActivity('settings',`${theme==='light'?'Light':'Dark'} mode enabled`,'',{key:'theme'});}

  const formSpecs={
    module:{title:'Module details',collection:'modules',fields:[['name','Module name','text',true],['code','Module code','text',false],['year','Academic year','select',true,years.map((x,i)=>[i+1,x])],['semester','Semester','select',true,[[1,'Semester 1'],[2,'Semester 2']]],['credits','Credits (optional, normally the last digit of the code)','number',false],['description','Description','textarea',false],['color','Accent color','color',false],['icon','Module icon / symbol','text',false],['additional','Additional module (e.g. pre-university Intensive course): not part of the GPA, no code needed','checkbox',false],['nonGpa','Non-GPA module (shown on the result sheet as NGPA)','checkbox',false],['archived','Archive this module','checkbox',false]]},
    assignment:{title:'Assignment details',collection:'assignments',fields:[['title','Assignment title','text',true],['moduleId','Module','module',true],['description','Description','textarea',false],['issueDate','Issue date','date',false],['dueDate','Due date','date',false],['priority','Priority','select',true,[['Low','Low'],['Medium','Medium'],['High','High']]],['status','Status','select',true,[['Not Started','Not Started'],['In Progress','In Progress'],['Completed','Completed'],['Submitted','Submitted']]],['personalNotes','Personal notes','textarea',false],['attachmentUrl','Assignment document URL','url',false]]},
    note:{title:'Study note',collection:'notes',fields:[['title','Note title','text',true],['moduleId','Related module','module',false],['topic','Topic / category','text',false],['content','Your note','textarea',false],['tags','Tags (comma separated)','text',false],['pinned','Pin this note','checkbox',false]]},
    exam:{title:'Examination / result',collection:'exams',fields:[['name','Examination name','text',true],['moduleId','Module','module',true],['date','Examination date','date',false],['time','Start time','time',false],['endTime','End time','time',false],['venue','Venue / hall','text',false],['marks','Marks','number',false],['grade','Grade','text',false],['credits','Credits','number',false],['status','Results status','select',true,[['Scheduled','Scheduled'],['Pending','Pending'],['Released','Released']]],['remarks','Personal remarks','textarea',false]]},
    event:{title:'Timetable item',collection:'events',fields:[['title','Title','text',true],['type','Session type','select',true,[['Lecture','Lecture'],['Tutorial','Tutorial'],['Laboratory','Laboratory'],['Practical','Practical'],['Personal Study','Personal Study']]],['moduleId','Module','module',false],['date','Date','date',true],['startTime','Starting time','time',true],['endTime','Ending time','time',true],['location','Location','text',false],['description','Description','textarea',false]]},
    countdown:{title:'Countdown',collection:'countdowns',fields:[['title','What are you counting down to?','text',true],['date','Date','date',true],['time','Time (optional)','time',false],['moduleId','Which module is this countdown for?','module',false],['color','Colour','swatches',false],['note','Note (optional)','textarea',false]]},
    study:{title:'Study session',collection:'sessions',fields:[['title','Study objective / title','text',true],['moduleId','Module','module',true],['date','Study date','date',true],['startTime','Start time','time',false],['duration','Planned duration (hours)','number',false],['completed','Completed','checkbox',false],['notes','Session notes','textarea',false]]},
    file:{title:'Add resource link',collection:'files',fields:[['name','Resource title','text',true],['moduleId','Related module','module',false],['category','Category','select',true,[['Resources','Resources'],['Lecture Materials','Lecture Materials'],['Tutorials','Tutorials'],['Practicals','Practicals'],['Past Papers','Past Papers']]],['url','URL','url',true],['description','Description','textarea',false]]},
    resourceLink:{title:'External resource link',collection:'files',fields:[['name','Resource title','text',true],['moduleId','Related module','module',false],['category','Category','select',true,[['Resources','Resources'],['Lecture Materials','Lecture Materials'],['Tutorials','Tutorials'],['Practicals','Practicals'],['Past Papers','Past Papers']]],['url','URL','url',true],['description','Description','textarea',false]]}
  };
  function openForm(type,id=null,defaults={}){if(type==='file'&&!id){chooseFiles(fileFilter==='All'?'Resources':fileFilter,defaults.moduleId||currentModuleId);return;}const spec=formSpecs[type];if(!spec)return;if(type==='countdown'){const field=spec.fields.find(f=>f[0]==='targetId');if(field)field[4]=[['','Countdown details'],...state.assignments.map(a=>[`assignment:${a.id}`,`Assignment: ${a.title}`]),...state.exams.map(e=>[`exam:${e.id}`,`Exam: ${e.name}`]),...state.events.map(e=>[`event:${e.id}`,`Event: ${e.title}`]),...taskList().map(t=>[`studyTask:${t.id}`,`Task: ${t.title}`]),...state.sessions.map(t=>[`study:${t.id}`,`Session: ${t.title}`])];}const existing=id?state[spec.collection].find(x=>x.id===id):null;const data={...(existing||{}),...defaults};const attDraft=type==='assignment'?{kept:[...(data.attachments||[])],added:[]}:null;if(type==='countdown'&&!data.date){const dd=new Date();dd.setDate(dd.getDate()+1);data.date=isoOf(dd);}const fields=spec.fields.map(([name,label,kind,required,opts])=>{let input='';const val=data[name]??(name==='priority'?'Medium':name==='status'?(type==='assignment'?'Not Started':type==='exam'?'Scheduled':''):name==='color'?'#7d98ff':name==='icon'?'◈':'');if(kind==='select'){input=`<select name="${name}" ${required?'required':''}>${(opts||[]).map(([v,l])=>`<option value="${esc(v)}" ${String(val)===String(v)?'selected':''}>${esc(l)}</option>`).join('')}</select>`;}else if(kind==='module'){input=`<select name="moduleId" ${required?'required':''}>${moduleOptions(activeModules(),val,{first:[['',type==='countdown'?'Common — university-wide (no module)':'Select a module']],label:m=>`${m.name} · ${m.code||'No code'}`})}</select>`;}else if(kind==='swatches'){const cur=String(val||'#7d98ff');input=`<div class="fswatches">${['#7d98ff','#a78cff','#f3b66b','#6fdc9f','#4fd0c0','#5ccfff','#c3e06a','#ff9a5a','#f08aa0'].map(c=>`<label class="fsw" style="--c:${c}"><input type="radio" name="${name}" value="${c}" ${cur.toLowerCase()===c?'checked':''}><i></i></label>`).join('')}</div>`;}else if(kind==='textarea'){input=`<textarea name="${name}" ${required?'required':''} placeholder="Write here...">${esc(val)}</textarea>`;}else if(kind==='checkbox'){input=`<label style="display:flex;align-items:center;gap:8px;color:var(--bright)"><input type="checkbox" name="${name}" ${val?'checked':''} style="width:auto;min-height:auto"> ${label}</label>`;}else{input=`<input type="${kind}" name="${name}" value="${esc(val)}" ${name==='title'&&type==='countdown'?'placeholder="Model exam, practical, results day…"':''} ${required?'required':''} ${kind==='number'?'step="any"':''}>`;}
      return `<div class="form-field ${['textarea','swatches'].includes(kind)?'full':''}">${kind==='checkbox'?'':`<label>${label}${required?' *':''}</label>`}${input}</div>`;}).join('');const html=`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>${id?'Edit':'Create'} ${spec.title.toLowerCase()}</h2><button class="icon-btn" data-close-modal>×</button></div><form id="entityForm"><div class="modal-body"><div class="form-grid">${fields}${attDraft?attachmentFieldHtml():''}</div></div><div class="modal-foot"><button type="button" class="button button-quiet" data-close-modal>Cancel</button>${id?`<button type="button" class="button button-danger" id="deleteEntity">Delete</button>`:''}<button class="button button-primary" type="submit">${id?'Save changes':'Create'}</button></div></form></div>`;showModal(html);$('[data-close-modal]').onclick=closeModal;$$('[data-close-modal]').forEach(b=>b.onclick=closeModal);if(attDraft)bindAttachmentField(attDraft);$('#entityForm').onsubmit=async e=>{e.preventDefault();const fd=new FormData(e.currentTarget);const item={...data};for(const [key,value] of fd.entries()){item[key]=value;}for(const [name,,kind] of spec.fields){if(kind==='checkbox')item[name]=!!$(`[name="${name}"]`,e.currentTarget)?.checked;}if(type==='module'){item.year=Number(item.year);item.semester=Number(item.semester);item.archived=!!item.archived;item.credits=item.credits===''||item.credits===undefined?undefined:Number(item.credits);}if(type==='assignment'&&item.dueDate&&item.issueDate&&item.dueDate<item.issueDate){toast('Due date cannot be earlier than issue date.','error');return;}if(type==='study'&&id&&(item.startTime!==(data.startTime||'')||Number(item.duration)!==Number(data.duration||0)))item.endTime='';if(type==='study'&&item.startTime&&item.endTime&&item.endTime<=item.startTime){toast('End time must be later than start time.','error');return;}if(type==='study'&&item.startTime&&!item.endTime&&Number(item.duration)>0){const total=Number(item.startTime.slice(0,2))*60+Number(item.startTime.slice(3))+Number(item.duration)*60;if(total<1440)item.endTime=`${String(Math.floor(total/60)).padStart(2,'0')}:${String(Math.floor(total%60)).padStart(2,'0')}`;}if(type==='study'&&item.lessonId){const lesson=lessonList().find(l=>l.id===item.lessonId);if(lesson)lesson.revisionDate=item.date;}if(type==='event'&&item.startTime&&item.endTime&&item.endTime<=item.startTime){toast('End time must be later than start time.','error');return;}if(attDraft){try{item.attachments=await commitAttachments(attDraft,data.attachments||[]);}catch(err){console.error(err);toast('Could not store an attachment. Browser storage may be unavailable.','error');return;}}if(id){Object.assign(existing,item,{updatedAt:new Date().toISOString()});if(type==='exam')reflectExamIntoTimetable(existing); /* v8 */}else{item.id=uid();item.createdAt=new Date().toISOString();if(type==='assignment'||type==='lesson')item.status=item.status||'Not Started';if(type==='study'){item.type='Study';if(item.startTime&&item.endTime){const mins=t=>Number(t.slice(0,2))*60+Number(t.slice(3));item.duration=(mins(item.endTime)-mins(item.startTime))/60;}}state[spec.collection].push(item);}save();closeModal();if(type==='module'&&id&&item.archived&&currentModuleId===id){page=`semester-${item.year}-${item.semester}`;currentModuleId=null;}render();notifyActivity(ACT_SECTION[type]||'general',`${ACT_LABEL[type]||'Item'} ${id?'updated':'created'}`,actClip(item.title||item.name||''),{key:`${type}:${item.id||id}:${id?'edit':'new'}`});};if(id)$('#deleteEntity').onclick=()=>{closeModal();confirmDelete(`${type}:${id}`);};}
  function showModal(html){$('#modalRoot').innerHTML=html;document.body.style.overflow='hidden';const first=$('input:not([type=checkbox]),textarea,select',$('#modalRoot'));if(first)setTimeout(()=>first.focus(),50);}
  function closeModal(){$('#modalRoot').innerHTML='';document.body.style.overflow='';}
  window.unideskCloseTop=()=>closeTop(document); // used by the window's ✕ button
  window.unideskWindowAction=action=>windowAction(document,action); // used by the window's minimise / restore-down buttons
  function confirmDelete(key){const [type,id]=key.split(':');const map={lesson:'lessons',studyTask:'studyTasks',module:'modules',assignment:'assignments',note:'notes',exam:'exams',event:'events',session:'sessions',study:'sessions',countdown:'countdowns'};if(type==='file'){const f=state.files.find(x=>x.id===id);if(!f)return;showModal(`<div class="modal"><div class="modal-head"><h2>Remove resource?</h2><button class="icon-btn" data-close-modal>×</button></div><div class="modal-body"><p style="color:var(--bright);font-size:14.6px">Remove <strong>${esc(f.name)}</strong> from your library?</p></div><div class="modal-foot"><button class="button button-quiet" data-close-modal>Cancel</button><button class="button button-danger" id="confirmRemove">Remove</button></div></div>`);$$('[data-close-modal]').forEach(b=>b.onclick=closeModal);$('#confirmRemove').onclick=async()=>{state.files=state.files.filter(x=>x.id!==id);await deleteBlob(id);save();closeModal();render();notifyActivity('files','Resource removed',actClip(f.name),{key:'file-del:'+id});};return;}const collection=map[type];if(!collection)return;const item=state[collection].find(x=>x.id===id);if(!item)return;showModal(`<div class="modal"><div class="modal-head"><h2>Delete this item?</h2><button class="icon-btn" data-close-modal>×</button></div><div class="modal-body"><p style="color:var(--bright);font-size:14.6px">This will permanently remove <strong>${esc(item.name||item.title)}</strong> from this browser's workspace.</p></div><div class="modal-foot"><button class="button button-quiet" data-close-modal>Cancel</button><button class="button button-danger" id="confirmRemove">Delete</button></div></div>`);$$('[data-close-modal]').forEach(b=>b.onclick=closeModal);$('#confirmRemove').onclick=()=>{if(type==='assignment')(item.attachments||[]).forEach(f=>deleteBlob(f.id));if(type==='module')state.assignments.filter(x=>x.moduleId===id).forEach(a=>(a.attachments||[]).forEach(f=>deleteBlob(f.id)));state[collection]=state[collection].filter(x=>x.id!==id);if(type==='module'){state.assignments=state.assignments.filter(x=>x.moduleId!==id);state.notes=state.notes.filter(x=>x.moduleId!==id);state.files=state.files.filter(x=>x.moduleId!==id);state.events=state.events.filter(x=>x.moduleId!==id);state.exams=state.exams.filter(x=>x.moduleId!==id);state.sessions=state.sessions.filter(x=>x.moduleId!==id);state.lessons=lessonList().filter(x=>x.moduleId!==id);state.studyTasks=taskList().filter(x=>x.moduleId!==id);}save();closeModal();render();notifyActivity(ACT_SECTION[type]||'general',`${ACT_LABEL[type]||'Item'} deleted`,actClip(item.name||item.title),{key:`${type}:${id}:del`});};}

  // Uploaded file bodies are stored in IndexedDB; metadata remains in the workspace backup.
  const DB_NAME='unidesk-file-store', DB_VERSION=1;
  function openDB(){return new Promise((resolve,reject)=>{if(!('indexedDB'in window)){reject(new Error('IndexedDB is not available'));return;}const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains('blobs'))db.createObjectStore('blobs',{keyPath:'id'});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
  async function putBlob(id,file){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction('blobs','readwrite');tx.objectStore('blobs').put({id,blob:file});tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};});}
  async function getBlob(id){const db=await openDB();return new Promise((resolve,reject)=>{const tx=db.transaction('blobs','readonly'),r=tx.objectStore('blobs').get(id);r.onsuccess=()=>{db.close();resolve(r.result?.blob);};r.onerror=()=>{db.close();reject(r.error);};});}
  async function deleteBlob(id){try{const db=await openDB();await new Promise((resolve,reject)=>{const tx=db.transaction('blobs','readwrite');tx.objectStore('blobs').delete(id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});db.close();}catch(e){console.warn(e);}}
  let uploadContext={category:'Resources',moduleId:null,paperType:null};let pastPaperTab='Question Papers';
  function chooseFiles(category='Resources',moduleId=null,paperType=null){uploadContext={category,moduleId,paperType};$('#hiddenFileInput').accept='';$('#hiddenFileInput').click();}
  $('#hiddenFileInput').addEventListener('change',async e=>{const files=[...e.target.files];if(!files.length)return;let added=0;for(const file of files){const id=uid();try{await putBlob(id,file);state.files.push({id,name:file.name,size:file.size,type:file.type,category:uploadContext.category,moduleId:uploadContext.moduleId,...(uploadContext.category==='Past Papers'?{paperType:uploadContext.paperType||'Question Papers'}:{}),createdAt:new Date().toISOString(),isUpload:true});added++;}catch(err){console.error(err);toast(`Could not store ${file.name}. Browser storage may be unavailable.`,'error');}}save();e.target.value='';render();if(added)notifyActivity('files',added===1?'File added':`${added} files added`,added===1?actClip(files[0].name):uploadContext.category,{key:'upload:'+files.map(f=>f.name).join('|')});});
  async function previewFile(id,metaOverride){const meta=metaOverride||state.files.find(f=>f.id===id);if(!meta)return;if(meta.url){window.open(meta.url,'_blank','noopener,noreferrer');return;}try{const blob=await getBlob(id);if(!blob){toast('File data is not available in this browser.','error');return;}const type=blob.type||meta.type||(/\.pdf$/i.test(meta.name)?'application/pdf':'');if(type.includes('pdf')){const {openPdf}=await import('./viewer/viewer.js');await openPdf(blob,meta.name,metaOverride?undefined:meta.id);return;}if(type.startsWith('image/')){const {openImages}=await import('./viewer/image.js');const list=metaOverride?[meta]:state.files.filter(f=>!f.url&&(f.type||'').startsWith('image/'));openImages(list.map(f=>({name:f.name,load:()=>getBlob(f.id)})),list.findIndex(f=>f.id===id));return;}await openOutside(id,meta,blob);}catch(e){toast('Could not preview this file.','error');}}
  // Word, PowerPoint, Excel and other files open in the app Windows uses for them.
  async function openOutside(id,meta,blob){
    const desk=window.parent.unideskFiles||window.unideskFiles;
    if(!desk){toast('Preview is not available for this format. Downloading it instead.');return downloadFile(id,meta);}
    try{toast(`Opening ${meta.name}…`);if(await desk.open(meta.name,await blob.arrayBuffer())==='folder')toast('Windows cannot open this type safely, so it is shown in its folder.');}
    catch(err){console.error(err);toast(`Could not open ${meta.name}. Use Download instead.`,'error');}
  }
  async function downloadFile(id,metaOverride){const meta=metaOverride||state.files.find(f=>f.id===id);if(!meta)return;if(meta.url){window.open(meta.url,'_blank','noopener,noreferrer');return;}try{const blob=await getBlob(id);if(!blob){toast('File data is not available in this browser.','error');return;}const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=meta.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){toast('Could not download this file.','error');}}

  // ---- assignment attachments: files are kept in the same IndexedDB store as other uploads (so they are in backups)
  const ATT_MAX_BYTES=25*1024*1024;
  const attClip=`<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.7 8.7a1.8 1.8 0 0 1-2.6-2.6l8-8"/></svg>`;
  function attachmentChips(a){const list=a.attachments||[];if(!list.length)return'';return `<div class="att-chips">${list.map(f=>`<button type="button" class="att-chip" data-open-att="${esc(a.id)}:${esc(f.id)}" title="${esc(f.name)} · ${fmtBytes(f.size||0)}">${attClip}<span>${esc(f.name)}</span></button>`).join('')}</div>`;}
  function attachmentFieldHtml(){return `<div class="form-field full att-field"><label>Attachments <small style="font-weight:500;opacity:.7">(optional)</small></label><div class="att-list" id="attList"></div><button type="button" class="att-add" id="attAdd"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg><span><strong>Add files</strong><small>PDF, Word, slides, images, ZIP… · up to 25 MB each · saved inside your backup</small></span></button><input type="file" id="attInput" multiple hidden></div>`;}
  function bindAttachmentField(draft){
    const list=$('#attList'),input=$('#attInput'),add=$('#attAdd');if(!list||!input||!add)return;
    const paint=()=>{const rows=[...draft.kept.map(f=>({f,kept:true})),...draft.added.map(x=>({f:{name:x.file.name,size:x.file.size},key:x.key}))];list.innerHTML=rows.map((r,i)=>`<div class="att-row"><span class="att-name" title="${esc(r.f.name)}">${attClip}<span>${esc(r.f.name)}</span></span><small>${fmtBytes(r.f.size||0)}${r.kept?'':' · new'}</small><button type="button" class="icon-btn" data-att-remove="${i}" aria-label="Remove ${esc(r.f.name)}">×</button></div>`).join('');$$('[data-att-remove]',list).forEach(b=>b.onclick=()=>{const i=Number(b.dataset.attRemove);if(i<draft.kept.length)draft.kept.splice(i,1);else draft.added.splice(i-draft.kept.length,1);paint();});};
    const take=files=>{for(const file of files){if(file.size>ATT_MAX_BYTES){toast(`${file.name} is larger than 25 MB.`,'error');continue;}draft.added.push({key:uid(),file});}paint();};
    add.onclick=()=>input.click();
    input.onchange=()=>{take([...input.files]);input.value='';};
    add.addEventListener('dragover',e=>{e.preventDefault();add.classList.add('over');});
    add.addEventListener('dragleave',()=>add.classList.remove('over'));
    add.addEventListener('drop',e=>{e.preventDefault();add.classList.remove('over');take([...(e.dataTransfer?.files||[])]);});
    paint();
  }
  async function commitAttachments(draft,original){
    const out=[...draft.kept],created=[];
    try{for(const {file} of draft.added){const id=uid();await putBlob(id,file);created.push(id);out.push({id,name:file.name,size:file.size,type:file.type||''});}}
    catch(err){for(const id of created){try{await deleteBlob(id);}catch(e){}}throw err;}
    const keep=new Set(draft.kept.map(f=>f.id));
    for(const f of original)if(!keep.has(f.id)){try{await deleteBlob(f.id);}catch(e){console.warn(e);}}
    return out;
  }
  document.addEventListener('click',e=>{const b=e.target.closest('[data-open-att]');if(!b)return;e.preventDefault();const [aid,fid]=b.dataset.openAtt.split(':');const a=state.assignments.find(x=>x.id===aid),f=a&&(a.attachments||[]).find(x=>x.id===fid);if(f)previewFile(f.id,f);});

  // ---- clear all files in a module tab + Past Papers sub-tabs
  function confirmClearFiles(moduleId,category,paperType){
    const m=moduleById(moduleId),items=moduleFilesFor(moduleId,category,paperType);if(!items.length)return;
    const label=category==='Past Papers'?`Past Papers › ${paperType}`:category;
    showModal(`<div class="modal"><div class="modal-head"><h2>Clear all files?</h2><button class="icon-btn" data-close-modal>×</button></div><div class="modal-body"><p style="color:var(--bright);font-size:14.6px">Remove all <strong>${items.length}</strong> item${items.length===1?'':'s'} from <strong>${esc(label)}</strong>${m?` in <strong>${esc(m.name)}</strong>`:''}? This cannot be undone.</p></div><div class="modal-foot"><button class="button button-quiet" data-close-modal>Cancel</button><button class="button button-danger" id="confirmClear">Clear all</button></div></div>`);
    $$('[data-close-modal]').forEach(b=>b.onclick=closeModal);
    $('#confirmClear').onclick=async()=>{const btn=$('#confirmClear');btn.disabled=true;const ids=new Set(items.map(f=>f.id));await Promise.allSettled(items.filter(f=>f.isUpload&&!f.url).map(f=>deleteBlob(f.id)));state.files=state.files.filter(f=>!ids.has(f.id));save();closeModal();render();toast(`${ids.size} item${ids.size===1?'':'s'} cleared from ${label}`);};
  }
  document.addEventListener('click',e=>{
    const c=e.target.closest('[data-clear-files]');if(c){e.preventDefault();confirmClearFiles(c.dataset.moduleId,c.dataset.clearFiles,c.dataset.paperType||null);return;}
    const t=e.target.closest('[data-paper-tab]');if(t){e.preventDefault();pastPaperTab=PAPER_TYPES.includes(t.dataset.paperTab)?t.dataset.paperTab:'Question Papers';render();}
  });
  function openFileMenu(id){const f=state.files.find(x=>x.id===id);if(!f)return;showModal(`<div class="modal"><div class="modal-head"><h2>Resource details</h2><button class="icon-btn" data-close-modal>×</button></div><div class="modal-body"><strong>${esc(f.name)}</strong><p style="font-size:12.2px;color:var(--soft)">${esc(f.category)} · ${fmtBytes(f.size||0)}</p><div class="form-field" style="margin-top:12px"><label>Rename resource</label><input id="renameFile" value="${esc(f.name)}"></div><div class="form-field" style="margin-top:12px"><label>Category</label><select id="recat">${['Lecture Materials','Tutorials','Practicals','Past Papers','Resources'].map(c=>`<option ${c===f.category?'selected':''}>${c}</option>`).join('')}</select></div><div class="form-field" id="paperTypeWrap" style="margin-top:12px;${f.category==='Past Papers'?'':'display:none'}"><label>Paper type</label><select id="paperTypeSel">${PAPER_TYPES.map(t=>`<option ${t===paperTypeOf(f)?'selected':''}>${t}</option>`).join('')}</select></div></div><div class="modal-foot"><button class="button button-danger" id="removeFile">Remove</button><button class="button button-quiet" data-close-modal>Cancel</button><button class="button button-primary" id="saveFile">Save</button></div></div>`);$$('[data-close-modal]').forEach(b=>b.onclick=closeModal);$('#recat').onchange=()=>{$('#paperTypeWrap').style.display=$('#recat').value==='Past Papers'?'':'none';};$('#removeFile').onclick=()=>{closeModal();confirmDelete(`file:${id}`);};$('#saveFile').onclick=()=>{f.name=$('#renameFile').value.trim()||f.name;f.category=$('#recat').value;if(f.category==='Past Papers')f.paperType=$('#paperTypeSel').value;else delete f.paperType;save();closeModal();render();toast('Resource updated');};}

  function captureWorkspace(){
    settleTimer();
    state.workspaceView={page,currentModuleId,moduleTab,assignmentFilter,noteQuery,fileFilter,selectedMonth:selectedMonth.toISOString(),selectedCalendarDate,openedYears:[...openedYears],openedSemesters:[...openedSemesters],settingsTab,studyTab,scheduleView,studyDate,lessonModule,lessonYear,lessonSemester,profileTab,examTab,scopes:{...scopes},timer:{...timer,running:false,deadline:0,lastTick:0}};
    return JSON.parse(JSON.stringify(state));
  }
  function restoreWorkspaceView(){
    const v=state.workspaceView;if(!v)return;
    page=v.page||page;currentModuleId=v.currentModuleId||null;moduleTab=v.moduleTab||moduleTab;assignmentFilter=v.assignmentFilter||assignmentFilter;noteQuery=v.noteQuery||'';fileFilter=v.fileFilter||fileFilter;
    if(v.selectedMonth&&!Number.isNaN(Date.parse(v.selectedMonth)))selectedMonth=new Date(v.selectedMonth);selectedCalendarDate=v.selectedCalendarDate||selectedCalendarDate;
    openedYears=new Set(v.openedYears||[...openedYears]);openedSemesters=new Set(v.openedSemesters||[...openedSemesters]);settingsTab=v.settingsTab||settingsTab;studyTab=v.studyTab||studyTab;scheduleView=v.scheduleView||scheduleView;studyDate=v.studyDate||studyDate;lessonModule=v.lessonModule||'';lessonYear=v.lessonYear||'';lessonSemester=v.lessonSemester||'';profileTab=v.profileTab||profileTab;examTab=v.examTab||examTab;scopes={...scopes,...(v.scopes||{})};
    if(v.timer)Object.assign(timer,v.timer,{running:false,deadline:0,lastTick:0});
  }
  async function allLocalBlobs(){const db=await openDB();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('blobs','readonly'),r=tx.objectStore('blobs').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}finally{db.close();}}
  async function replaceLocalBackup(incoming,records,deleteIds=null){
    const db=await openDB(),previous=localStorage.getItem(STORAGE_KEY);
    try{await new Promise((resolve,reject)=>{const tx=db.transaction('blobs','readwrite'),store=tx.objectStore('blobs');if(deleteIds===null)store.clear();else for(const id of deleteIds)store.delete(id);for(const record of records)store.put(record);
      try{localStorage.setItem(STORAGE_KEY,JSON.stringify(incoming));}catch(error){tx.abort();reject(error);return;}
      tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>{if(previous===null)localStorage.removeItem(STORAGE_KEY);else localStorage.setItem(STORAGE_KEY,previous);reject(tx.error||new Error('Restore failed. Your original workspace was retained.'));};
    });}finally{db.close();}
  }
  // ---- selective backup & restore (section rules live in backup-sections.js)
  const sectionLabels=ids=>SECTIONS.filter(s=>ids.includes(s.id)).map(s=>s.label);
  // One checklist for both dialogs. Everything available starts ticked (full backup / restore).
  function sectionPicker({title,intro,source,available,action,onConfirm,tags}){
    const rows=SECTIONS.map(s=>{const ok=available.includes(s.id),n=ok?countItems(source,s.id):null;return `<label class="bk-row${ok?'':' off'}"><input type="checkbox" value="${s.id}" ${ok?'checked':'disabled'}><span class="bk-text"><strong>${esc(s.label)}${n===null?'':` <em>${n}</em>`}</strong><small>${ok?esc(s.hint):'Not in this backup, so yours stays as it is'}</small></span>${ok&&tags?`<span class="bk-tag" data-bk-tag></span>`:''}</label>`;}).join('');
    showModal(`<div class="modal bk-modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>${title}</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><div class="modal-body"><p class="bk-intro">${intro}</p><div class="bk-tools"><button type="button" class="button button-quiet" data-bk-all>Select all</button><button type="button" class="button button-quiet" data-bk-none>Clear all</button><span id="bkCount" aria-live="polite"></span></div><div class="bk-list">${rows}</div></div><div class="modal-foot"><button class="button button-quiet" data-close-modal>Cancel</button><button class="button button-primary" id="bkConfirm"></button></div></div>`);
    const root=$('#modalRoot'),boxes=$$('.bk-row input:not(:disabled)',root),button=$('#bkConfirm');
    const chosen=()=>boxes.filter(b=>b.checked).map(b=>b.value);
    const sync=()=>{const n=chosen().length;$('#bkCount').textContent=`${n} of ${boxes.length} selected`;button.disabled=!n;button.textContent=action(n,n===boxes.length);for(const box of boxes){const tag=$('[data-bk-tag]',box.closest('.bk-row'));if(tag){tag.textContent=box.checked?'Replace':'Keep mine';tag.classList.toggle('replace',box.checked);}}};
    boxes.forEach(b=>b.onchange=sync);
    $('[data-bk-all]',root).onclick=()=>{boxes.forEach(b=>b.checked=true);sync();};
    $('[data-bk-none]',root).onclick=()=>{boxes.forEach(b=>b.checked=false);sync();};
    $$('[data-close-modal]',root).forEach(b=>b.onclick=closeModal);
    button.onclick=async()=>{const ids=chosen(),all=ids.length===boxes.length;button.disabled=true;button.textContent='Working…';await onConfirm(ids,all);};
    sync();
  }
  function backupResult(ok,title,message,groups=[]){
    showModal(`<div class="modal bk-modal" role="alertdialog" aria-modal="true"><div class="modal-head"><h2><span class="bk-mark ${ok?'ok':'bad'}">${ok?'✓':'!'}</span>${esc(title)}</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><div class="modal-body"><p class="bk-intro">${esc(message)}</p>${groups.filter(g=>g[1].length).map(([name,list])=>`<h4 class="bk-group">${esc(name)}</h4><ul class="bk-result">${list.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`).join('')}</div><div class="modal-foot"><button class="button button-primary" data-close-modal>Done</button></div></div>`);
    $$('[data-close-modal]').forEach(b=>b.onclick=closeModal);
  }
  // PDF markup lives outside the workspace state, so it is added only for backup and restore.
  const backupSource=()=>({...captureWorkspace(),pdfMarks:collectPdfData(localStorage)});
  function exportData(deliver=null){
    const source=backupSource();
    sectionPicker({title:'Export backup',intro:'Everything is selected for a full backup. Untick anything you want to leave out.',source,available:SECTION_IDS,action:(n,all)=>all?'Export full backup':`Export ${n} section${n===1?'':'s'}`,onConfirm:(ids,all)=>runExport(ids,all,deliver)});
  }
  async function buildBackup(ids,all){
      const full=backupSource(),snapshot=all?full:pickSections(full,ids);
      let records=cloudUser?[]:await allLocalBlobs();
      if(!all)records=selectRecords(full,records,ids);
      // Very large media stays on this PC only: the backup is zipped in memory and would not cope.
      const bigMedia=markLargeForBackup(snapshot.media||[]);if(Array.isArray(snapshot.media))snapshot.media=bigMedia.list;
      const bigIds=new Set(bigMedia.skipped.map(m=>m.id));records=records.filter(r=>!bigIds.has(r.id));
      const have=new Set(records.map(r=>r.id));
      const optional=[];
      const required=(snapshot.files||[]).filter(f=>f.isUpload&&!f.url).map(f=>f.id);
      if(snapshot.settings?.appearance?.hasImage||snapshot.settings?.appearance?.bg==='image')required.push('app-bg');
      // v8: the exam timetable PDF and a custom alarm sound must be inside the backup too
      if(snapshot.examTimetable?.fileId)required.push(snapshot.examTimetable.fileId);
      (snapshot.assignments||[]).forEach(a=>(a.attachments||[]).forEach(f=>required.push(f.id)));
      (snapshot.media||[]).filter(m=>m.source==='local').forEach(m=>{if(!m.outsideBackup)required.push(m.id);if(m.hasThumb&&!have.has(thumbBlobId(m.id)))optional.push(thumbBlobId(m.id));});
      if(snapshot.settings?.alarm?.sound==='custom')required.push('alarm-sound');if(snapshot.settings?.notifSound?.sound==='custom')required.push('notif-sound');
      for(const id of optional){if(have.has(id))continue;const blob=await getBlob(id);if(blob){records.push({id,blob});have.add(id);}}
      for(const id of required){if(have.has(id))continue;const blob=await getBlob(id);if(!blob)throw new Error(`Cannot create the backup: missing file ${(snapshot.files?.find(f=>f.id===id)||(snapshot.assignments||[]).flatMap(a=>a.attachments||[]).find(f=>f.id===id))?.name||id}. Restore the original file first.`);records.push({id,blob});have.add(id);}
      const options=all?{}:{sections:ids,moduleRefs:(full.modules||[]).map(m=>({id:m.id,code:m.code}))};
      return {blob:await createBackup(snapshot,records,options),records,skipped:bigMedia.skipped};
  }
  async function runExport(ids,all,deliver){
    try{
      const {blob,records,skipped}=await buildBackup(ids,all),stamp=deliver?`-${Date.now()}`:'',leftOut=skipped.length?[[`Large media kept on this PC only (over ${formatSize(BACKUP_MEDIA_MAX)} each)`,skipped.map(m=>m.title)]]:[];
      if(deliver){const cloudName=`unidesk-${all?'complete':'partial'}-${todayISO()}${stamp}.unidesk`;await deliver(cloudName,new Uint8Array(await blob.arrayBuffer()));backupResult(true,'Saved to Google Drive',`${cloudName} was uploaded.`,[['Included',sectionLabels(ids)],...leftOut]);return;}
      const url=URL.createObjectURL(blob),a=document.createElement('a'),name=`unidesk-${all?'complete':'partial'}-${todayISO()}.unidesk`;
      a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
      notifyActivity('backups','Backup exported',all?'Includes all uploaded files and images':`${ids.length} selected sections`,{key:'backup-export'});
      backupResult(true,'Backup ready',`${name} holds ${records.length} file${records.length===1?'':'s'}. If a save window opens, choose where to keep it.`,[['Included',sectionLabels(ids)],['Left out',sectionLabels(SECTION_IDS.filter(id=>!ids.includes(id)))],...leftOut]);
    }catch(error){backupResult(false,'Backup not created',error.message||'Could not create the backup.');}
  }
  async function importData(e){
    const file=e.target.files?.[0];e.target.value='';if(!file)return;
    try{
      let backup;
      if(file.name.toLowerCase().endsWith('.json')){const state=JSON.parse(await file.text());validateState(state);backup={state,records:null,sections:null,moduleRefs:[]};}
      else backup=await readBackup(await file.arrayBuffer());
      const available=availableSections(backup.state,backup.sections);
      // Backups made before PDF markup existed are still complete ones.
      const complete=!backup.sections&&SECTION_IDS.every(id=>id==='pdfMarks'||available.includes(id));
      sectionPicker({title:'Restore backup',intro:`Ticked sections are replaced by the backup. Unticked sections are not touched.${backup.records===null?' This older JSON backup has no uploaded files or background image.':''}`,source:backup.state,available,tags:true,action:(n,all)=>all&&complete?'Restore everything':`Restore ${n} section${n===1?'':'s'}`,onConfirm:(ids,all)=>runRestore(backup,ids,all&&complete)});
    }catch(error){backupResult(false,'Cannot open this backup',`${error.message||'The file could not be read.'} Your workspace was not changed.`);}
  }
  // Cloud mode has no transaction, so remember the originals and put them back on failure.
  async function writeCloudBlobs(records){
    const originals=[];
    try{for(const record of records){originals.push({id:record.id,blob:await getBlob(record.id)});await putBlob(record.id,record.blob);}}
    catch(error){for(const original of originals){try{if(original.blob)await putBlob(original.id,original.blob);else await deleteBlob(original.id);}catch{}}throw error;}
  }
  async function runRestore(backup,ids,everything){
    const {state:incoming,records}=backup;
    try{
      let merged,unlinked=0;
      if(everything){
        const {pdfMarks:_,...saved}=incoming;
        merged={...initialState(),...saved,files:incoming.files||[],profile:{...initialState().profile,...incoming.profile},settings:{...initialState().settings,...incoming.settings}};
        if(records!==null){if(!cloudUser)await replaceLocalBackup(merged,records);else await writeCloudBlobs(records);}
      }else{
        const result=mergeSections(captureWorkspace(),incoming,ids,{snapshot:records!==null,moduleRefs:backup.moduleRefs,defaults:initialState()});
        const {pdfMarks:_,...rest}=result.state;merged=rest;unlinked=result.unlinked;
        const picked=records===null?[]:selectRecords(incoming,records,ids);
        if(!cloudUser){if(records!==null)await replaceLocalBackup(merged,picked,result.deleteIds.filter(id=>!picked.some(r=>r.id===id)));else localStorage.setItem(STORAGE_KEY,JSON.stringify(merged));}
        else await writeCloudBlobs(picked);
      }
      const {pdfMarks,...workspace}=merged;state=workspace;
      let marksFailed=false;
      if(ids.includes('pdfMarks')&&Array.isArray(incoming.pdfMarks)){try{replacePdfData(localStorage,incoming.pdfMarks);}catch{marksFailed=true;}}
      if(everything)restoreWorkspaceView();
      if(ids.includes('planner')){Object.assign(timer,state.timerSettings||{},{running:false,deadline:0,lastTick:0,sessionId:null});timer.remaining=timer.focus*60;}
      if(ids.includes('exams'))syncTimetableExams();
      save();applyAppearance();applySidebar();await loadBgImage();render();
      notifyActivity('backups','Backup restored',everything?'Files and images included':`${ids.length} selected sections`,{key:'backup-restore'});
      const notes=[];
      if(marksFailed)notes.push('PDF highlights could not be restored: browser storage is full. Your current highlights were kept.');
      if(records===null)notes.push('Attachments from this older backup must be added again.');
      if(unlinked)notes.push(`${unlinked} item${unlinked===1?' points':'s point'} to a module you do not have. Restore Modules from the same backup to reconnect.`);
      backupResult(true,'Restore complete',everything?'Your workspace now matches the backup.':'Only the sections you ticked were changed.',[['Restored',sectionLabels(ids)],['Left untouched',sectionLabels(SECTION_IDS.filter(id=>!ids.includes(id)))],['Please note',notes]]);
    }catch(error){backupResult(false,'Restore failed',`${error.message||'Could not restore the backup.'} Your original workspace was kept.`);}
  }

  // ---- Google Drive (desktop app only; the bridge comes from preload.cjs on the top window)
  const driveApi=window.parent.unideskCloud||window.unideskCloud;
  async function bindDrive(){
    const box=$('#driveBox');if(!box)return;
    if(!driveApi){box.innerHTML='<span class="form-help">Available in the installed desktop app only.</span>';return;}
    const fail=error=>backupResult(false,'Google Drive problem',error.message);
    try{
      const s=await driveApi.status();
      const button=(id,label,kind='secondary')=>`<button class="button button-${kind}" id="${id}">${label}</button>`;
      const intro=s.connected||s.configured?'':'<p class="form-help">Optional. To save backups to your own Google Drive, add a Google “Desktop app” sign-in file (made free in Google Cloud Console: APIs &amp; Services → Credentials → Create OAuth client ID → Desktop app → Download JSON). Not needed for anything else, and “Back up to a file” above always works.</p>';
      box.innerHTML=intro+`<div class="setting-actions">${s.connected?button('driveBackup','Back up to Drive','primary')+button('driveRestore','Restore from Drive'):s.configured?button('driveConnect','Connect Google Drive','primary'):button('driveSetup','Add Google client file','primary')+'<input type="file" id="driveClient" accept=".json" hidden>'}${s.connected||(s.configured&&!s.builtin)?button('driveOff',s.connected?'Disconnect':'Remove setup','quiet'):''}</div>`;
      const on=(id,fn)=>{const b=$('#'+id,box);if(b)b.onclick=async()=>{b.disabled=true;try{await fn();}catch(error){fail(error);}b.disabled=false;};};
      on('driveSetup',()=>$('#driveClient').click());
      if($('#driveClient'))$('#driveClient').onchange=async e=>{try{await driveApi.setup(await e.target.files[0].text());bindDrive();}catch(error){fail(error);}};
      on('driveConnect',async()=>{toast('Finish signing in using your browser');await driveApi.connect();await bindDrive();});
      on('driveOff',async()=>{await driveApi.disconnect();await bindDrive();});
      on('driveBackup',()=>exportData(driveApi.upload));
      on('driveRestore',async()=>{
        const files=await driveApi.list();
        if(!files.length)return backupResult(false,'No Drive backups','Back up to Drive first.');
        showModal(`<div class="modal bk-modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>Drive backups</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><div class="modal-body"><div class="bk-list">${files.map(f=>`<button type="button" class="button button-quiet" data-drive-file="${esc(f.id)}">${esc(f.name)} · ${fmtBytes(Number(f.size)||0)}</button>`).join('')}</div></div></div>`);
        $('[data-close-modal]').onclick=closeModal;
        $$('[data-drive-file]').forEach(b=>b.onclick=async()=>{b.disabled=true;b.textContent='Downloading…';try{const bytes=await driveApi.download(b.dataset.driveFile);await importData({target:{files:[new File([bytes],'drive.unidesk')],value:''}});}catch(error){fail(error);}});
      });
    }catch(error){box.innerHTML=`<span class="form-help">${esc(error.message)}</span><div class="setting-actions"><button class="button button-quiet" id="driveReset">Reset Google setup</button></div>`;$('#driveReset').onclick=async()=>{await driveApi.disconnect();bindDrive();};}
  }

  // ---- Sync between devices. Rules: sync-engine.js / sync.js / sync-policy.js. Screens and timer: sync-glue.js.
  async function applySynced({state:next,marks,removeIds}){
    const incoming={...next};delete incoming.welcomePending;   // joined an existing workspace: no welcome screen
    const merged={...initialState(),...incoming,profile:{...initialState().profile,...incoming.profile},settings:{...initialState().settings,...incoming.settings}};
    await replaceLocalBackup(merged,[],removeIds.filter(id=>!undoHoldBlob(id)));   // files a step may still need for Undo are kept
    state=merged;
    try{replacePdfData(localStorage,marks);}catch(e){console.warn('Synced PDF marks could not be saved',e);}
    save();applyAppearance();applySidebar();await loadBgImage();render();
  }
  syncGlue=initSync({
    $,esc,showModal,closeModal,toast,backupResult,driveApi,
    when:t=>when(t),
    capture:()=>captureWorkspace(),
    collectMarks:()=>collectPdfData(localStorage),
    allBlobs:()=>allLocalBlobs(),
    getBlob:id=>getBlob(id),putBlob:(id,blob)=>putBlob(id,blob),
    applyMerged:applySynced,
    isBusy:()=>{
      const m=$('#modalRoot')?.firstElementChild,a=document.activeElement;
      const modal=!!m&&!m.hasAttribute('data-sync-progress');   // sync's own progress box does not count
      return modal||!!document.querySelector('.pv')||/^(INPUT|TEXTAREA|SELECT)$/.test(a?.tagName||'')||!!a?.isContentEditable;
    },
    inCloudMode:()=>!!cloudUser,
  });

  // ---- automatic backups (rules in auto-backup.js). Settings stay on this PC, outside backups.
  const AUTO_KEY='unidesk-auto-backup';
  const autoLoad=()=>{try{const v=JSON.parse(localStorage.getItem(AUTO_KEY))||{};return {cfg:{...auto.DEFAULTS,...v.cfg},status:v.status||{}};}catch{return {cfg:{...auto.DEFAULTS},status:{}};}};
  const autoSave=(cfg,status)=>localStorage.setItem(AUTO_KEY,JSON.stringify({cfg,status}));
  let autoRunning=false;
  const when=t=>t?new Date(t).toLocaleString([],{weekday:'short',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'}):'Never';
  function autoStatus(){
    const el=$('#autoStatus');if(!el)return;
    const {cfg,status}=autoLoad(),next=auto.nextRun(cfg,status);
    const nextText=!cfg.on?'Off':autoRunning?'Backing up now…':!next?'Not scheduled':next.due?'Due now':when(next.time);
    el.innerHTML=`<strong>Next run:</strong> ${esc(nextText)}<br><strong>Last success:</strong> ${esc(when(status.lastSuccess))}${status.error?`<br><span class="auto-error"><strong>Last attempt failed:</strong> ${esc(status.error)} (${esc(when(status.errorAt))}${status.gaveUp===status.retryKey?', gave up for that day':', will retry inside the window'})</span>`:''}`;
  }
  async function autoTick(){
    if(autoRunning||!driveApi)return;
    const {cfg,status}=autoLoad(),run=auto.nextRun(cfg,status);
    if(!run?.due)return autoStatus();
    autoRunning=true;autoStatus();
    let result;
    try{
      const s=await driveApi.status();if(!s.connected)throw new Error('Google Drive is not connected.');
      const name=`unidesk-auto-${run.key}.unidesk`;
      // Already uploaded (for example, the app closed before recording it)? Do not upload twice.
      if(!(await driveApi.list()).some(f=>f.name===name)){
        const {blob}=await buildBackup(SECTION_IDS,true),bytes=new Uint8Array(await blob.arrayBuffer());
        if(Date.now()>=run.end.getTime())throw new Error('The backup window closed before the upload could start.');
        await driveApi.upload(name,bytes,run.end.getTime());
      }
      result=latest=>auto.succeeded(latest,run.key);
      notifyActivity('backups','Automatic backup saved',name,{key:`auto-${run.key}`});
    }catch(error){
      result=latest=>auto.failed(latest,run.key,error.message||'Backup failed.');
      toast('Automatic backup failed. See Settings → Data & backup.');
    }
    const latest=autoLoad();autoSave(latest.cfg,result(latest.status));
    autoRunning=false;autoStatus();
  }
  function bindAuto(){
    const box=$('#autoBox');if(!box)return;
    if(!driveApi){box.innerHTML='<span class="form-help">Available in the installed desktop app only.</span>';return;}
    const {cfg}=autoLoad(),option=(v,label,current)=>`<option value="${v}" ${v===current?'selected':''}>${label}</option>`;
    const field=(label,control,show='')=>`<label class="auto-field" ${show?`data-show="${show}"`:''}><span>${label}</span>${control}</label>`;
    box.innerHTML=`<label class="auto-on"><input type="checkbox" id="autoOn" ${cfg.on?'checked':''}> Turn on automatic backup</label><div class="auto-grid">
      ${field('Destination','<select id="autoDest"><option value="drive">Google Drive</option></select>')}
      ${field('Repeat',`<select id="autoEvery">${['daily','weekly','monthly','yearly','custom'].map(v=>option(v,v==='custom'?'Every N days':v[0].toUpperCase()+v.slice(1),cfg.every)).join('')}</select>`)}
      ${field('Month',`<select id="autoMonth">${Array.from({length:12},(_,i)=>option(i+1,new Date(2026,i,1).toLocaleString([],{month:'long'}),cfg.month)).join('')}</select>`,'yearly')}
      ${field('Day of month',`<input type="number" id="autoDay" min="1" max="31" value="${cfg.day}">`,'monthly yearly')}
      ${field('Every how many days',`<input type="number" id="autoGap" min="1" max="365" value="${cfg.gap}">`,'custom')}
      ${field('Only between',`<input type="time" id="autoFrom" value="${cfg.from}">`)}
      ${field('and',`<input type="time" id="autoTo" value="${cfg.to}">`)}</div>
      <div class="auto-days" data-show="weekly">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((n,i)=>`<label><input type="checkbox" value="${i}" ${cfg.days.includes(i)?'checked':''}> ${n}</label>`).join('')}</div>
      <div class="setting-actions"><button class="button button-primary" id="autoSaveBtn">Save schedule</button></div><p id="autoStatus" class="auto-status" aria-live="polite"></p>`;
    const show=()=>$$('[data-show]',box).forEach(el=>el.hidden=!el.dataset.show.split(' ').includes($('#autoEvery').value));
    $('#autoEvery').onchange=show;show();
    $('#autoSaveBtn').onclick=()=>{
      const next={on:$('#autoOn').checked,destination:'drive',every:$('#autoEvery').value,days:$$('.auto-days input:checked',box).map(i=>Number(i.value)),day:Number($('#autoDay').value),month:Number($('#autoMonth').value),gap:Number($('#autoGap').value),from:$('#autoFrom').value,to:$('#autoTo').value,since:Date.now()};
      const problem=auto.validate(next);if(problem)return toast(problem);
      // A new schedule clears old failures but remembers the last backed-up day.
      const {status}=autoLoad();autoSave(next,{done:status.done,lastSuccess:status.lastSuccess});
      toast('Schedule saved');autoTick();
    };
    autoStatus();
  }
  setInterval(autoTick,30000);setTimeout(autoTick,8000);

  // ---- launch at Windows startup (Windows itself holds the setting, so it is never in backups)
  const startupApi=window.parent.unideskStartup||window.unideskStartup;
  async function bindStartup(){
    const box=$('#startupBox');if(!box)return;
    if(!startupApi){box.innerHTML='<span class="form-help">Available in the installed desktop app only.</span>';return;}
    try{
      const s=await startupApi.status();
      const text=!s.supported?'Available in the installed Windows app only.':s.blocked?'Off: disabled in Task Manager or Windows Settings. Tick the box to turn it back on.':s.enabled?'On: UniDesk opens when you sign in to Windows.':'Off: UniDesk opens only when you start it.';
      box.innerHTML=`<label class="auto-on"><input type="checkbox" id="startupOn" ${s.enabled?'checked':''} ${s.supported?'':'disabled'}> Launch UniDesk when Windows starts</label><p class="form-help" aria-live="polite">${esc(text)}</p>`;
      $('#startupOn').onchange=async e=>{e.target.disabled=true;try{await startupApi.set(e.target.checked);toast(e.target.checked?'UniDesk will open at startup':'Startup launch turned off');}catch(error){toast(error.message);}bindStartup();};
    }catch(error){box.innerHTML=`<span class="form-help">${esc(error.message)}</span>`;}
  }
  // Pick up changes made in Task Manager while UniDesk was in the background.
  window.addEventListener('focus',()=>bindStartup());

  // ---- keep running in the system tray (stored by the desktop app, not in backups)
  const trayApi=window.parent.unideskBackground||window.unideskBackground;
  async function bindTray(){
    const box=$('#trayBox');if(!box)return;
    if(!trayApi){box.innerHTML='<span class="form-help">Available in the installed desktop app only.</span>';return;}
    try{
      const s=await trayApi.status();
      box.innerHTML=`<label class="auto-on"><input type="checkbox" id="trayOn" ${s.enabled?'checked':''}> Keep UniDesk running in the system tray when I close the window</label><p class="form-help" aria-live="polite">${s.enabled?'On: closing hides UniDesk, so reminders and backups continue. Quit from the tray icon.':'Off: closing the window quits UniDesk.'}</p>`;
      $('#trayOn').onchange=async e=>{e.target.disabled=true;try{await trayApi.set(e.target.checked);}catch(error){toast(error.message);}bindTray();};
    }catch(error){box.innerHTML=`<span class="form-help">${esc(error.message)}</span>`;}
  }

  // ---- AI assistant (Gemini). The key is encrypted by the desktop app and is never read back into the page.
  const aiApi=window.parent.unideskAi||window.unideskAi;
  async function bindAi(){
    const box=$('#aiBox');if(!box)return;
    if(!aiApi){box.innerHTML='<span class="form-help">Available in the installed desktop app only.</span>';return;}
    try{
      const s=await aiApi.status();
      box.innerHTML=`<p class="form-help">Adds ✨ AI to the PDF viewer: explain, summarise, ask questions and make flashcards. <b>Only the text you select or the page you are on is sent to Google</b> when you press a button. Nothing is sent while this is off. Get a free key at aistudio.google.com (Get API key). The free tier has limits and Google's own data terms apply.</p>
      <label class="auto-on"><input type="checkbox" id="aiOn" ${s.enabled?'checked':''} ${s.hasKey?'':'disabled'}> Turn on the AI assistant</label>
      <div class="row-btns" style="margin-top:12px;flex-wrap:wrap"><input type="password" class="filter-input" id="aiKey" autocomplete="off" spellcheck="false" style="flex:1;min-width:220px" aria-label="Gemini API key" placeholder="${s.hasKey?'Key saved. Paste a new one to replace it':'Paste your Gemini API key'}"><button class="button button-primary" id="aiSave">Save key</button>${s.hasKey?'<button class="button button-quiet" id="aiRemove">Remove key</button>':''}</div>
      <div class="row-btns" style="margin-top:12px;flex-wrap:wrap"><select id="aiModel" class="filter-input" aria-label="Model"><option value="" ${s.auto?'selected':''}>Automatic${s.auto&&s.model?` (now ${esc(s.model)})`:' (newest Flash)'}</option>${s.model&&!s.auto?`<option value="${esc(s.model)}" selected>${esc(s.model)}</option>`:''}</select><button class="button button-secondary" id="aiRefresh" ${s.hasKey?'':'disabled'}>Refresh models</button><button class="button button-secondary" id="aiTest" ${s.hasKey?'':'disabled'}>Test connection</button></div>
      <p class="form-help" id="aiMsg" aria-live="polite">${s.encryption?(s.hasKey?'Key saved (encrypted with Windows).':'No key saved yet.'):'Windows encryption is unavailable, so a key cannot be saved.'}</p>`;
      const msg=t=>{const m=$('#aiMsg');if(m)m.textContent=t;};
      const guard=fn=>async e=>{const b=e.currentTarget;b.disabled=true;try{await fn();}catch(error){msg(error.message);toast(error.message);}b.disabled=false;};
      $('#aiOn').onchange=async e=>{e.target.disabled=true;try{await aiApi.setEnabled(e.target.checked);}catch(error){toast(error.message);}bindAi();};
      $('#aiSave').onclick=guard(async()=>{const k=$('#aiKey').value;await aiApi.setKey(k);$('#aiKey').value='';toast('Key saved');bindAi();});
      const rm=$('#aiRemove');if(rm)rm.onclick=guard(async()=>{await aiApi.clearKey();toast('Key removed');bindAi();});
      $('#aiModel').onchange=guard(async()=>{await aiApi.setModel($('#aiModel').value);msg('Model saved.');});
      $('#aiRefresh').onclick=guard(async()=>{
        msg('Loading models…');const list=await aiApi.models(),cur=$('#aiModel').value;
        $('#aiModel').innerHTML=`<option value="">Automatic (newest Flash)</option>${list.map(m=>`<option value="${esc(m.name)}" ${m.name===cur?'selected':''}>${esc(m.label)}</option>`).join('')}`;
        msg(`${list.length} model${list.length===1?'':'s'} found.`);
      });
      $('#aiTest').onclick=guard(async()=>{msg('Testing…');const r=await aiApi.test();msg(`Works ✔ using ${r.model}.`);toast('AI connection works');});
    }catch(error){box.innerHTML=`<span class="form-help">${esc(error.message)}</span>`;}
  }

  // ---- PDF viewer shortcuts (stored on this PC with the other viewer settings; the viewer reads them on every key press)
  let scStop=null;
  function bindShortcuts(note=''){
    scStop?.();scStop=null;
    const box=$('#scBox');if(!box)return;
    const current=()=>{try{return localStorage.getItem(SC.KEYS_KEY);}catch{return null;}};
    const store=next=>{try{next?localStorage.setItem(SC.KEYS_KEY,next):localStorage.removeItem(SC.KEYS_KEY);}catch{toast('Could not save the shortcut');}};
    const b=SC.bindings(current());
    box.innerHTML=`<p class="form-help" id="scMsg" aria-live="polite">${esc(note||'Press Change, then the keys you want. Escape cancels. Single keys (like R) only work when you are not typing in a box. Escape always closes things and cannot be changed.')}</p>
      <div class="sc-list">${SC.ACTIONS.map(a=>`<div class="sc-row"><span>${esc(a.label)}</span><kbd>${esc(SC.show(b.byId[a.id]))}</kbd><span class="sc-btns"><button type="button" class="button button-secondary" data-sc-change="${a.id}">Change</button><button type="button" class="button button-quiet" data-sc-clear="${a.id}">Clear</button><button type="button" class="button button-quiet" data-sc-reset="${a.id}">Reset</button></span></div>`).join('')}</div>
      <div class="row-btns" style="margin-top:14px"><button type="button" class="button button-quiet" id="scResetAll">Reset all shortcuts</button></div>`;
    const capture=(id,btn)=>{
      btn.textContent='Press keys…';
      const onKey=e=>{
        e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();
        if(e.key==='Escape')return bindShortcuts('Cancelled.');
        const combo=SC.comboOf(e);if(!combo)return; // a lone Ctrl, Shift or Alt: wait for the real key
        const r=SC.assign(current(),id,combo);
        if(r.error){const m=$('#scMsg');if(m)m.textContent=r.error;return;} // stay in capture mode and try again
        store(r.raw);bindShortcuts(`${SC.label(id)} is now ${combo}.`);
      };
      window.addEventListener('keydown',onKey,true);scStop=()=>window.removeEventListener('keydown',onKey,true);
    };
    box.onclick=e=>{
      const t=e.target.closest('button');if(!t)return;const d=t.dataset;
      if(d.scChange){scStop?.();scStop=null;capture(d.scChange,t);}
      else if(d.scClear){store(SC.unassign(current(),d.scClear).raw);bindShortcuts(`${SC.label(d.scClear)} has no shortcut now.`);}
      else if(d.scReset){store(SC.reset(current(),d.scReset));bindShortcuts(`${SC.label(d.scReset)} is back to its default.`);}
      else if(t.id==='scResetAll'){store('');bindShortcuts('All shortcuts are back to the defaults.');}
    };
  }

  // Header interactions
  $('#mobileMenu').onclick=openSidebar;$('#sidebarClose').onclick=closeSidebar;$('#sidebarBackdrop').onclick=closeSidebar;
  $('#collapseYears').onclick=()=>{if(openedYears.size){openedYears.clear();openedSemesters.clear();}else{years.forEach((_,i)=>openedYears.add(String(i+1)));[1,2,3,4].forEach(y=>[1,2].forEach(s=>openedSemesters.add(`${y}-${s}`)));}renderTree();};
  $('#themeToggle').onclick=()=>setTheme(document.body.classList.contains('light-mode')?'dark':'light');
  $('#profileSettings').onclick=()=>setPage('settings');
  const search=$('#globalSearch'),results=$('#searchResults');search.addEventListener('focus',()=>{$('.search-wrap').classList.add('search-open');});search.addEventListener('blur',()=>setTimeout(()=>{$('.search-wrap').classList.remove('search-open');results.classList.remove('show');},180));search.addEventListener('input',()=>{const q=search.value.trim().toLowerCase();if(!q){results.classList.remove('show');return;}const matches=[];activeModules().forEach(m=>{if(`${m.name} ${m.code}`.toLowerCase().includes(q))matches.push({type:'Module',title:m.name,sub:m.code,action:()=>navigateModule(m.id)});});state.assignments.forEach(a=>{if(`${a.title} ${a.description}`.toLowerCase().includes(q))matches.push({type:'Assignment',title:a.title,sub:moduleName(a.moduleId),action:()=>setPage('assignments')});});state.notes.forEach(n=>{if(`${n.title} ${n.content} ${n.topic}`.toLowerCase().includes(q))matches.push({type:'Note',title:n.title,sub:moduleName(n.moduleId),action:()=>setPage('notes')});});state.files.forEach(f=>{if(f.name.toLowerCase().includes(q))matches.push({type:'File',title:f.name,sub:f.category,action:()=>previewFile(f.id)});});state.countdowns.forEach(c=>{if(c.title.toLowerCase().includes(q))matches.push({type:'Countdown',title:c.title,sub:c.date,action:()=>setPage('countdowns')});});results.innerHTML=matches.slice(0,8).map((m,i)=>`<button class="search-result" data-search-result="${i}">${esc(m.title)}<small>${m.type} · ${esc(m.sub||'')}</small></button>`).join('')||`<div style="padding:10px;color:var(--soft);font-size:13.4px">No results found.</div>`;results.classList.add('show');$$('[data-search-result]').forEach(b=>b.onclick=()=>{matches[Number(b.dataset.searchResult)].action();search.value='';results.classList.remove('show');});});
  document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();search.focus();}if(e.key==='Escape'){if($('#modalRoot').firstElementChild)closeModal();closeSidebar();}});


  /* =====================================================================
     UniDesk v2 — icons, live clock, profile panel, quick add, dashboard FX
     ===================================================================== */
  const ICON_PATHS = {"home": "<path d=\"M3 11l9-8 9 8\"/><path d=\"M5 10v10h5v-6h4v6h5V10\"/>", "assignments": "<rect x=\"6\" y=\"4\" width=\"12\" height=\"17\" rx=\"2\"/><path d=\"M9 4h6v3H9z\"/><path d=\"M9 12h6M9 16h4\"/>", "notes": "<path d=\"M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z\"/><path d=\"M14 3v5h5M9 13h6M9 17h4\"/>", "files": "<path d=\"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/>", "timetable": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"17\" rx=\"2\"/><path d=\"M3 9h18M9 9v12M15 9v12\"/>", "calendar": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M8 3v4M16 3v4M3 10h18\"/>", "exams": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><circle cx=\"12\" cy=\"12\" r=\"5\"/><circle cx=\"12\" cy=\"12\" r=\"1.5\"/>", "planner": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/>", "settings": "<path d=\"M4 7h10M18 7h2M4 17h2M10 17h10\"/><circle cx=\"16\" cy=\"7\" r=\"2\"/><circle cx=\"8\" cy=\"17\" r=\"2\"/>", "sun": "<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"/>", "bell": "<path d=\"M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8\"/><path d=\"M10 21h4\"/>", "search": "<circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"M20 20l-4-4\"/>", "plus": "<path d=\"M12 5v14M5 12h14\"/>", "clock": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/>", "menu": "<path d=\"M4 6h16M4 12h16M4 18h16\"/>", "x": "<path d=\"M6 6l12 12M18 6L6 18\"/>", "check": "<path d=\"M5 12l5 5 9-10\"/>", "moon": "<path d=\"M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z\"/>", "module": "<path d=\"M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z\"/><path d=\"M4 21V5M9 8h6\"/>", "upload": "<path d=\"M12 16V4M7 9l5-5 5 5\"/><path d=\"M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4\"/>", "timer": "<circle cx=\"12\" cy=\"13\" r=\"8\"/><path d=\"M12 9v4l2 2M9 2h6\"/>", "edit": "<path d=\"M4 20h4L19 9l-4-4L4 16z\"/><path d=\"M13.5 6.5l4 4\"/>", "trash": "<path d=\"M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6\"/>", "camera": "<path d=\"M4 8h3l2-3h6l2 3h3v11H4z\"/><circle cx=\"12\" cy=\"13\" r=\"3.5\"/>", "play": "<path d=\"M7 4l13 8-13 8z\"/>", "task": "<rect x=\"6\" y=\"4\" width=\"12\" height=\"17\" rx=\"2\"/><path d=\"M9 4h6v3H9z\"/><path d=\"M9 12h6M9 16h4\"/>"};
  const svgi = (name,size=20,sw=1.8) => `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]||''}</svg>`;
  const isoOf = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches || getPf().animations===false;
  let freshNav = true, stopFx = () => {};
  let drawerOpen = false, pMonth = new Date(), pSel = todayISO();
  const KIND = { assignment:{c:'#e7af6b',l:'Assignment'}, exam:{c:'#b194ff',l:'Exam'}, countdown:{c:'#f08aa0',l:'Countdown'}, event:{c:'#6d9aff',l:'Class'}, study:{c:'#5ccbbd',l:'Study'} };

  const APDEF={mode:'dark',accent:null,bg:'none',blur:0,dim:35,glass:78,glassOn:true,gblur:14,autoMatch:true,scale:100,palette:null,hasImage:false,imgPalette:null};
  const PFDEF={animations:true,particles:true,ticker:true,weekStrip:true,clock24:false,seconds:true,restoreAuto:false};
  const getAp=()=>({...APDEF,mode:state.settings.theme||'dark',...(state.settings.appearance||{})});
  const getPf=()=>({...PFDEF,...(state.settings.prefs||{})});
  // ---------- Live date & time (shown in the top bar on every page)
  const clockEls={t:$('#clockTime'),d:$('#clockDate'),w:$('#liveClock')};
  const dateFmt=new Intl.DateTimeFormat('en-US',{weekday:'short',day:'numeric',month:'short',year:'numeric'});
  const fullFmt=new Intl.DateTimeFormat('en-US',{dateStyle:'full',timeStyle:'long'});
  let clockFmt=null,clockKey='',clockMinute=-1;
  function tickClock(){
    const d=new Date(),pf=getPf(),key=`${pf.seconds}|${pf.clock24}`;
    if(key!==clockKey){clockKey=key;clockFmt=new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',second:pf.seconds?'2-digit':undefined,hour12:!pf.clock24});clockMinute=-1;}
    const t=clockFmt.format(d);if(clockEls.t.textContent!==t)clockEls.t.textContent=t;
    const m=Math.floor(d.getTime()/60000);
    if(m!==clockMinute){clockMinute=m;clockEls.d.textContent=dateFmt.format(d);clockEls.w.title=fullFmt.format(d);}
  }
  tickClock(); setInterval(tickClock,1000);
  if(/Mac|iPhone|iPad/.test(navigator.platform)) $('.search-wrap kbd').textContent='⌘ K';

  // ---------- Shared data helpers
  function taskItems(){
    return [
      ...state.assignments.filter(a=>a.dueDate).map(a=>({kind:'assignment',id:a.id,date:a.dueDate,title:a.title,sub:moduleName(a.moduleId),done:['Completed','Submitted'].includes(a.status),overdue:isOverdue(a)})),
      ...state.exams.filter(e=>e.date).map(e=>({kind:'exam',id:e.id,date:e.date,title:e.name,sub:moduleName(e.moduleId),done:e.status==='Released'})),
      ...state.events.filter(e=>e.date).map(e=>({kind:'event',id:e.id,date:e.date,title:e.title,sub:`${e.startTime||''}${e.endTime?' – '+e.endTime:''}`.trim()||e.type||'Class',time:e.startTime||''})),
      ...state.countdowns.filter(c=>c.date).map(c=>({kind:'countdown',id:c.id,date:c.date,title:c.title,sub:cdWhen(c),done:false,time:c.time||''})),
      ...taskList().filter(t=>t.deadline).map(t=>({kind:'assignment',id:t.id,date:t.deadline,title:t.title,sub:moduleName(t.moduleId),done:!!t.completed,overdue:t.deadline<todayISO()&&!t.completed})),
      ...state.sessions.filter(s=>s.date).map(s=>({kind:'study',id:s.id,date:s.date,title:s.title||'Study session',sub:moduleName(s.moduleId),done:!!s.completed,time:s.startTime||''}))
    ].sort((a,b)=>(a.date+(a.time||'')).localeCompare(b.date+(b.time||'')));
  }
  function weekDates(){const d=new Date(),dow=(d.getDay()+6)%7;return Array.from({length:7},(_,i)=>isoOf(new Date(d.getFullYear(),d.getMonth(),d.getDate()-dow+i)));}
  function donutSvg(segs,total,size=140,stroke=15){
    const R=(size-stroke)/2-2,C=2*Math.PI*R,cx=size/2,vis=segs.filter(s=>s.v>0),gap=vis.length>1?3:0;let off=0;
    const arcs=vis.map(s=>{const len=Math.max(1,s.v/total*C-gap);const el=`<circle class="seg" cx="${cx}" cy="${cx}" r="${R}" fill="none" stroke="${s.c}" stroke-width="${stroke}" stroke-dasharray="${len} ${C-len}" stroke-dashoffset="${-off}" stroke-linecap="round" style="--c:${C}"/>`;off+=s.v/total*C;return el;}).join('');
    return `<svg viewBox="0 0 ${size} ${size}" class="donut-svg"><circle cx="${cx}" cy="${cx}" r="${R}" fill="none" stroke="var(--track)" stroke-width="${stroke}"/><g transform="rotate(-90 ${cx} ${cx})">${arcs}</g></svg>`;
  }
  const greeting=()=>{const h=new Date().getHours();return h<5?'Good night':h<12?'Good morning':h<17?'Good afternoon':h<21?'Good evening':'Good night';};

  // ---------- Quick add (redesigned)
  const QA=[['module','module','Module','Add an academic module','#7d98ff'],['assignment','assignments','Assignment','Track a deadline','#e7af6b'],['note','notes','Note','Capture an idea','#a78cff'],['file','upload','Upload files','Add a resource','#4fd0c0'],['event','calendar','Calendar event','Schedule a class','#6aa7ff'],['countdown','timer','Countdown','Count down to an event','#f08aa0'],['study','planner','Study session','Plan focused learning','#6fdc9f'],['exam','exams','Examination','Record an assessment','#ff9a5a']];
  function openQuickAdd(){
    showModal(`<div class="modal qa-modal" role="dialog" aria-modal="true" aria-labelledby="qaTitle"><div class="qa-head"><div><h2 id="qaTitle">Quick add</h2><p>What would you like to create?</p></div><button class="icon-btn" data-close-modal aria-label="Close">${svgi('x',20)}</button></div><div class="qa-grid">${QA.map(([kind,ic,title,sub,c],i)=>`<button class="qa-card" data-quick-type="${kind}" style="--c:${c}"><span class="qa-ico">${svgi(ic,26)}</span><span class="qa-txt"><strong>${title}</strong><small>${sub}</small></span><kbd>${i+1}</kbd></button>`).join('')}</div><div class="qa-foot"><span><kbd>1</kbd>–<kbd>8</kbd> choose quickly</span><span><kbd>Esc</kbd> close</span></div></div>`);
    $$('[data-close-modal]').forEach(b=>b.onclick=closeModal);
    $$('[data-quick-type]').forEach(b=>b.onclick=()=>pickQuick(b.dataset.quickType));
    setTimeout(()=>$('.qa-card')?.focus(),60);
  }
  function pickQuick(t){closeModal();openForm(t,null,{moduleId:currentModuleId});}

  // ---------- Profile panel (user summary, charts, task calendar)

  /* =====================================================================
     v3 — full-page Profile, Settings centre, appearance engine
     ===================================================================== */
  const ACCENTS=['#6c8cff','#8b7bff','#c06bff','#ff6b9d','#ff8a5b','#f3b66b','#4fd0a0','#3fc6e0'];
  const PRESET_BGS=[
    {id:'aurora',name:'Aurora',css:'linear-gradient(135deg,#0f1b4d,#4b2a8f 55%,#0e8fa0)',hue:262,mode:'dark'},
    {id:'sunset',name:'Sunset',css:'linear-gradient(135deg,#2b1055,#c2417a 55%,#ff9a5a)',hue:332,mode:'dark'},
    {id:'forest',name:'Forest',css:'linear-gradient(135deg,#06201c,#0f5a4a 55%,#6ecf9a)',hue:160,mode:'dark'},
    {id:'ocean',name:'Ocean',css:'linear-gradient(135deg,#051a33,#0a5a9c 55%,#5fd0f0)',hue:205,mode:'dark'},
    {id:'paper',name:'Paper',css:'linear-gradient(135deg,#f6f1e7,#ece4f5 55%,#dfeaf7)',hue:250,mode:'light'},
    {id:'mint',name:'Mint cloud',css:'linear-gradient(135deg,#e6f7f1,#d9ecf7 55%,#efe6fa)',hue:175,mode:'light'}];
  let settingsTab='General', bgUrl=null;

  // ---- colour helpers
  const hslHex=(h,s,l)=>{h=((h%360)+360)%360;s/=100;l/=100;const k=n=>(n+h/30)%12,a=s*Math.min(l,1-l),f=n=>l-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1)));return '#'+[f(0),f(8),f(4)].map(x=>Math.round(x*255).toString(16).padStart(2,'0')).join('');};
  const hexHue=hex=>{const r=parseInt(hex.slice(1,3),16)/255,g=parseInt(hex.slice(3,5),16)/255,b=parseInt(hex.slice(5,7),16)/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn;if(!d)return 225;let h=mx===r?((g-b)/d)%6:mx===g?(b-r)/d+2:(r-g)/d+4;return ((h*60)+360)%360;};
  function paletteFromCanvas(cv){
    const d=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data,bins=new Array(36).fill(0);let lum=0,sat=0,n=0;
    for(let i=0;i<d.length;i+=4){const r=d[i],g=d[i+1],b=d[i+2],mx=Math.max(r,g,b),mn=Math.min(r,g,b),v=mx/255,s=mx?(mx-mn)/mx:0;lum+=(.2126*r+.7152*g+.0722*b)/255;sat+=s;n++;
      if(s>.22&&v>.25){const dd=mx-mn;let h=mx===r?((g-b)/dd)%6:mx===g?(b-r)/dd+2:(r-g)/dd+4;h=((h*60)+360)%360;bins[Math.floor(h/10)%36]+=s*v;}}
    let best=0,bw=0;for(let i=0;i<36;i++){const w=bins[i]+bins[(i+1)%36]*.6+bins[(i+35)%36]*.6;if(w>bw){bw=w;best=i;}}
    const neutral=bw/n<.03;
    return{lum:lum/n,sat:sat/n,hue:neutral?225:best*10+5,neutral};
  }
  function resolveMode(A){if(A.mode==='dark'||A.mode==='light')return A.mode;if(A.bg!=='none'&&A.palette)return A.palette.lum>.5?'light':'dark';return window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}

  // ---- apply everything (theme, accent, tint, background, scale, prefs)
  function applyAppearance(){
    const A=getAp(),P=getPf(),mode=resolveMode(A),b=document.body,st=b.style;
    b.classList.toggle('light-mode',mode==='light');
    const hasBg=A.bg!=='none'&&(A.bg!=='image'||bgUrl);
    b.classList.toggle('has-bg',!!hasBg);
    const pal=A.autoMatch&&A.bg!=='none'?A.palette:null;
    let accent='#6c8cff',accent2='#a18aff';
    if(A.accent){accent=A.accent;accent2=hslHex(hexHue(A.accent)+42,72,mode==='dark'?68:55);}
    else if(pal){const h=pal.hue;accent=hslHex(h,pal.neutral?55:78,mode==='dark'?66:50);accent2=hslHex(h+45,70,mode==='dark'?68:54);}
    st.setProperty('--accent-ink',mode==='dark'?hslHex(hexHue(accent),92,80):hslHex(hexHue(accent),62,36));st.setProperty('--accent',accent);st.setProperty('--accent-2',accent2);st.setProperty('--blue',accent);st.setProperty('--blue-2',accent);st.setProperty('--violet',accent2);
    const tint=['--bg','--surface','--surface-2','--surface-3'];
    if(pal&&!pal.neutral){const h=pal.hue;const v=mode==='dark'?[[28,6],[24,9],[22,11.5],[20,15]]:[[45,95],[40,99],[38,97],[34,94]];tint.forEach((k,i)=>st.setProperty(k,hslHex(h,v[i][0],v[i][1])));}
    else tint.forEach(k=>st.removeProperty(k));
    // background layer
    const img=$('#bgLayer .bg-img'),shade=$('#bgLayer .bg-shade');
    if(hasBg){
      const preset=PRESET_BGS.find(p=>p.id===A.bg);
      img.style.backgroundImage=A.bg==='image'?`url("${bgUrl}")`:preset?.css||'none';
      img.style.filter=A.blur?`blur(${A.blur}px)`:'none';
      shade.style.background=mode==='light'?`rgba(250,252,255,${A.dim/100})`:`rgba(6,8,18,${A.dim/100})`;
    }
    st.setProperty('--glass',(A.glassOn===false?100:A.glass)+'%');st.setProperty('--gblur',(A.glassOn===false?0:A.gblur)+'px');
    st.zoom=A.scale===100?'':String(A.scale/100);b.classList.toggle('ui-large',A.scale>=112);
    b.classList.toggle('no-motion',P.animations===false);
    const ti=$('#themeToggle');if(ti)ti.innerHTML=svgi(mode==='light'?'moon':'sun',20);
    const tm=document.querySelector('meta[name=theme-color]');if(tm)tm.content=mode==='light'?'#f1f4fa':'#0b0d14';
  }
  async function loadBgImage(){
    const A=getAp();if(bgUrl){URL.revokeObjectURL(bgUrl);bgUrl=null;}
    if(A.bg==='image'){try{const blob=await getBlob('app-bg');if(blob)bgUrl=URL.createObjectURL(blob);else{state.settings.appearance={...A,bg:'none'};save();}}catch(e){console.warn(e);}}
    applyAppearance();
  }
  function setAp(patch,{persist=true,rerender=false}={}){state.settings.appearance={...getAp(),...patch};applyAppearance();if(persist)save();if(rerender)render();}
  async function handleBgFile(file){
    if(!file||!file.type.startsWith('image/')){toast('Please choose an image file.','error');return;}
    try{
      const bmp=await createImageBitmap(file),k=Math.min(1,2200/Math.max(bmp.width,bmp.height));
      const cv=document.createElement('canvas');cv.width=Math.round(bmp.width*k);cv.height=Math.round(bmp.height*k);cv.getContext('2d').drawImage(bmp,0,0,cv.width,cv.height);
      const small=document.createElement('canvas');small.width=small.height=48;small.getContext('2d').drawImage(bmp,0,0,48,48);
      const palette=paletteFromCanvas(small);
      const blob=await new Promise(r=>cv.toBlob(r,'image/jpeg',.86));
      await putBlob('app-bg',blob);
      state.settings.appearance={...getAp(),bg:'image',mode:'auto',accent:null,autoMatch:true,palette,imgPalette:palette,hasImage:true,dim:palette.lum>.5?30:40};
      save();await loadBgImage();render();
      toast(`Theme matched to your image — ${resolveMode(getAp())==='light'?'light':'dark'} mode`);
    }catch(e){console.error(e);toast('Could not use that image.','error');}
  }
  function pickPreset(id){const p=PRESET_BGS.find(x=>x.id===id);if(!p)return;setAp({bg:id,mode:'auto',accent:null,autoMatch:true,palette:{hue:p.hue,sat:.6,lum:p.mode==='light'?.82:.2,neutral:false},dim:p.mode==='light'?20:25,blur:0},{rerender:true});toast(`${p.name} background applied`);}
  function removeBg(){state.settings.appearance={...getAp(),bg:'none',palette:null,mode:'dark'};state.settings.theme='dark';save();loadBgImage().then(render);toast('Background removed');}
  function deleteImage(){deleteBlob('app-bg');const A=getAp();state.settings.appearance={...A,hasImage:false,imgPalette:null,...(A.bg==='image'?{bg:'none',palette:null,mode:'dark'}:{})};save();loadBgImage().then(render);toast('Your image was deleted');}
  function chooseImage(){const A=getAp(),pal=A.imgPalette||(A.bg==='image'?A.palette:null);if((A.hasImage||A.bg==='image')&&pal){setAp({bg:'image',palette:pal,imgPalette:pal,hasImage:true,mode:'auto',accent:null,autoMatch:true});loadBgImage().then(render);}else $('#bgInput').click();}

  // ---- Profile page (full page)
  function renderProfile(){
    const pt=`<div class="tabs"><button class="tab-btn ${profileTab==='Overview'?'active':''}" data-profile-tab="Overview">Overview</button><button class="tab-btn ${profileTab==='Lesson Tracker'?'active':''}" data-profile-tab="Lesson Tracker">Lesson Tracker</button></div>`;
    if(profileTab==='Lesson Tracker')return renderHeading('MY PROFILE','Lesson Tracker','')+pt+studyMetrics()+renderLessons(true);
    const p=state.profile,today=todayISO(),items=taskItems();
    const A=state.assignments,done=A.filter(a=>['Completed','Submitted'].includes(a.status)).length,over=A.filter(isOverdue).length;
    const inprog=A.filter(a=>a.status==='In Progress'&&!isOverdue(a)).length,notStarted=Math.max(0,A.length-done-over-inprog);
    const pct=A.length?Math.round(done/A.length*100):0;
    const studies=state.sessions.filter(s=>s.type==='Study'),sDone=studies.filter(s=>s.completed).length;
    const dueToday=items.filter(t=>t.date===today&&!t.done).length;
    const tiles=[['module','Active modules',activeModules().length,'#7d98ff'],['assignments','Pending tasks',pendingAssignments().length,'#e7af6b'],['check','Tasks completed',done,'#6fdc9f'],['planner','Study sessions done',sDone,'#4fd0c0'],['notes','Notes',state.notes.length,'#a78cff'],['files','Files & links',state.files.length,'#6aa7ff']];
    const days=Array.from({length:7},(_,i)=>{const d=new Date();d.setDate(d.getDate()-6+i);const iso=isoOf(d);const list=studies.filter(s=>s.date===iso);return{iso,l:d.toLocaleDateString('en-US',{weekday:'short'}),done:list.filter(s=>s.completed).length,plan:list.filter(s=>!s.completed).length};});
    const maxD=Math.max(1,...days.map(d=>d.done+d.plan));
    const load={};pendingAssignments().forEach(a=>{load[a.moduleId]=(load[a.moduleId]||0)+1;});
    const loadList=Object.entries(load).sort((a,b)=>b[1]-a[1]).slice(0,6),maxL=Math.max(1,...loadList.map(x=>x[1]));
    const y=pMonth.getFullYear(),mo=pMonth.getMonth(),first=new Date(y,mo,1),last=new Date(y,mo+1,0),off=(first.getDay()+6)%7;
    const cells=[];for(let i=0;i<off;i++)cells.push(null);for(let d=1;d<=last.getDate();d++)cells.push(new Date(y,mo,d));
    const byDate={};items.forEach(t=>(byDate[t.date]=byDate[t.date]||[]).push(t));
    const cal=cells.map(d=>{if(!d)return '<span class="pc-blank"></span>';const iso=isoOf(d),list=byDate[iso]||[],kinds=[...new Set(list.map(t=>t.kind))].slice(0,3);return `<button class="pc-day ${iso===today?'today':''} ${iso===pSel?'sel':''}" data-p-date="${iso}" aria-label="${fmtDate(iso,{weekday:'long',day:'numeric',month:'long'})}${list.length?`, ${list.length} item${list.length>1?'s':''}`:''}"><span>${d.getDate()}</span><i class="pc-dots">${kinds.map(k=>`<b style="background:${KIND[k].c}"></b>`).join('')}</i></button>`;}).join('');
    const sel=byDate[pSel]||[];
    const row=t=>{const canTick=t.kind==='assignment'||t.kind==='study';return `<div class="pt-row ${t.done?'done':''}">${canTick?`<button class="pt-check ${t.done?'on':''}" data-p-toggle="${t.kind}:${t.id}" aria-label="${t.done?'Mark as not done':'Mark as done'}">${t.done?svgi('check',15,2.6):''}</button>`:`<span class="pt-dot" style="background:${KIND[t.kind].c}"></span>`}<div class="pt-main"><strong>${esc(t.title)}</strong><small>${esc(t.sub)}${t.overdue&&!t.done?' · <b class="od">Overdue</b>':''}</small></div><span class="pt-kind" style="--c:${KIND[t.kind].c}">${KIND[t.kind].l}</span></div>`;};
    const upcoming=items.filter(t=>t.date>=today&&!t.done).slice(0,6);
    return `${pt}<div class="pf">
      <section class="pf-hero reveal" style="--i:0"><div class="hero-blob b1"></div><div class="hero-blob b3"></div><div class="hero-grid"></div>
        <div class="p-avatar big">${avatarInner()}<button class="avatar-edit" data-avatar-upload title="Change profile photo" aria-label="Change profile photo">${svgi('camera',18)}</button></div>
        <div class="pf-id"><div class="hero-eyebrow"><i class="pulse-dot"></i>MY PROFILE</div><h1>${esc(p.name||'Student')}</h1><p>${esc(p.degree||'')}${p.degree&&p.faculty?' · ':''}${esc(p.faculty||'')}</p><small>${esc(p.university||'')}</small></div>
        <div class="pf-side"><div class="pf-date"><small>TODAY</small><strong>${fmtDate(today,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</strong><span class="p-due ${dueToday?'has':''}">${dueToday?`${dueToday} item${dueToday>1?'s':''} due today`:'Nothing due today'}</span></div><button class="button button-glass" data-pf-edit>Edit profile</button></div>
      </section>
      <div class="p-tiles pf-tiles">${tiles.map(([ic,l,v,c],i)=>`<div class="p-tile reveal" style="--c:${c};--i:${i+1}"><span class="p-tile-ico">${svgi(ic,22)}</span><strong>${v}</strong><small>${l}</small></div>`).join('')}</div>
      <div class="pf-cols">
        <div class="pf-col">
          <section class="p-sec reveal" style="--i:4"><h3>Task progress</h3><div class="p-donut-row"><div class="donut-wrap">${donutSvg([{v:done,c:'#6fdc9f'},{v:inprog,c:'#f3b66b'},{v:notStarted,c:'#7d98ff'},{v:over,c:'#f07e8c'}],Math.max(1,A.length),160,17)}<div class="donut-mid"><strong>${pct}%</strong><small>complete</small></div></div><div class="p-legend">${[['Completed',done,'#6fdc9f'],['In progress',inprog,'#f3b66b'],['Not started',notStarted,'#7d98ff'],['Overdue',over,'#f07e8c']].map(([l,v,c])=>`<div><i style="background:${c}"></i><span>${l}</span><b>${v}</b></div>`).join('')}${A.length?'':'<p class="p-hint">Add assignments to see your progress here.</p>'}</div></div></section>
          <section class="p-sec reveal" style="--i:5"><h3>Study sessions <small>last 7 days</small></h3><div class="p-bars">${days.map((d,i)=>`<div class="p-bar-col ${d.iso===today?'today':''}"><div class="p-bar-stack">${d.plan?`<div class="p-bar plan" style="height:${d.plan/maxD*100}%;--i:${i}" title="${d.plan} planned"></div>`:''}${d.done?`<div class="p-bar done" style="height:${d.done/maxD*100}%;--i:${i}" title="${d.done} completed"></div>`:''}${!d.plan&&!d.done?'<div class="p-bar zero"></div>':''}</div><span>${d.l}</span></div>`).join('')}</div><div class="p-key"><span><i style="background:#4fd0c0"></i>Completed</span><span><i style="background:#7d98ff"></i>Planned</span></div></section>
          <section class="p-sec reveal" style="--i:6"><h3>Workload by module <small>pending assignments</small></h3>${loadList.length?`<div class="p-hbars">${loadList.map(([id,n],i)=>`<div class="p-hrow"><span title="${esc(moduleName(id))}">${esc(moduleName(id))}</span><div><em style="width:${n/maxL*100}%;--i:${i};background:${moduleById(id)?.color||'#7d98ff'}"></em></div><b>${n}</b></div>`).join('')}</div>`:'<p class="p-hint">No pending assignments — enjoy the breathing room.</p>'}</section>
        </div>
        <div class="pf-col">
          <section class="p-sec reveal" style="--i:4"><div class="p-sec-head"><h3>Task calendar</h3><div class="pc-nav"><button data-p-prev aria-label="Previous month">‹</button><strong>${pMonth.toLocaleDateString('en-US',{month:'long',year:'numeric'})}</strong><button data-p-next aria-label="Next month">›</button></div></div>
            <div class="pc-grid">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>`<span class="pc-name">${d}</span>`).join('')}${cal}</div>
            <div class="p-key cal">${Object.values(KIND).map(k=>`<span><i style="background:${k.c}"></i>${k.l}</span>`).join('')}</div>
            <div class="pt-head"><div><strong>${fmtDate(pSel,{weekday:'long',day:'numeric',month:'long'})}</strong><small>${sel.length?`${sel.length} item${sel.length>1?'s':''}`:'Nothing scheduled'}</small></div><button class="button button-secondary" data-p-add>${svgi('plus',16)} Add task</button></div>
            <div class="pt-list">${sel.map(row).join('')||'<p class="p-hint">No tasks, exams or classes on this day.</p>'}</div></section>
          <section class="p-sec reveal" style="--i:5"><h3>Coming up</h3>${upcoming.length?`<div class="pt-list">${upcoming.map(t=>`<div class="pt-row"><span class="pt-dot" style="background:${KIND[t.kind].c}"></span><div class="pt-main"><strong>${esc(t.title)}</strong><small>${esc(t.sub)}</small></div><span class="pt-when">${t.date===today?'Today':fmtDate(t.date,{day:'numeric',month:'short'})}</span></div>`).join('')}</div>`:'<p class="p-hint">Your upcoming tasks and exams will appear here.</p>'}</section>
        </div>
      </div></div>`;
  }
  function bindProfile(){
    const root=$('.pf');if(!root)return;
    root.addEventListener('click',e=>{
      const t=e.target.closest('[data-p-prev],[data-p-next],[data-p-date],[data-p-toggle],[data-p-add],[data-pf-edit]');if(!t)return;
      if(t.hasAttribute('data-pf-edit')){settingsTab='General';return setPage('settings');}
      if(t.hasAttribute('data-p-prev')){pMonth=new Date(pMonth.getFullYear(),pMonth.getMonth()-1,1);return render();}
      if(t.hasAttribute('data-p-next')){pMonth=new Date(pMonth.getFullYear(),pMonth.getMonth()+1,1);return render();}
      if(t.dataset.pDate){pSel=t.dataset.pDate;return render();}
      if(t.dataset.pToggle){const [k,id]=t.dataset.pToggle.split(':');
        if(k==='assignment'){const a=state.assignments.find(x=>x.id===id);if(a)a.status=['Completed','Submitted'].includes(a.status)?'Not Started':'Completed';else{const t=taskList().find(t=>t.id===id);if(t)t.completed=!t.completed;}}
        else{const s=state.sessions.find(x=>x.id===id);if(s)s.completed=!s.completed;}
        save();render();{const isA=k==='assignment'&&state.assignments.some(x=>x.id===id),it=k==='assignment'?(state.assignments.find(x=>x.id===id)||taskList().find(x=>x.id===id)):state.sessions.find(x=>x.id===id);if(it&&(it.completed||['Completed','Submitted'].includes(it.status)))notifyActivity(isA?'assignments':'planner',`${isA?'Assignment':k==='assignment'?'Study task':'Study session'} completed`,actClip(it.title),{key:'done:'+id});}return;}
      if(t.hasAttribute('data-p-add'))return openForm('assignment',null,{dueDate:pSel});
    });
  }

  // ---- Settings centre
  const sw=(key,label,desc,on)=>`<label class="st-row"><span class="st-txt"><strong>${label}</strong><small>${desc}</small></span><input type="checkbox" class="switch" data-pref="${key}" ${on?'checked':''}></label>`;
  const seg=(attr,opts,cur)=>`<div class="seg" role="group">${opts.map(([v,l])=>`<button type="button" class="${String(cur)===String(v)?'on':''}" ${attr}="${v}">${l}</button>`).join('')}</div>`;
  function renderSettings(){
    const A=getAp(),P=getPf(),mode=resolveMode(A),tabs=['General','Appearance','Preferences','Data & backup'];
    const preset=PRESET_BGS.find(p=>p.id===A.bg);
    const off=A.bg==='none'?'disabled':'',offCls=A.bg==='none'?'off':'';
    const prow=(t,d,ctl,cls='')=>`<div class="st-row pr ${cls}"><span class="st-txt"><strong>${t}</strong><small>${d}</small></span>${ctl}</div>`;
    let body='';
    if(settingsTab==='General'){
      body=`<div class="st-grid">
      <section class="st-card wide"><h3>Photos</h3><p>Use your own pictures instead of the letter and the “U”.</p><div class="photo-grid">
        <div class="photo-item"><div class="ph-prev round">${avatarInner()}</div><div class="ph-txt"><strong>Profile photo</strong><small>Shown in the top bar, sidebar and on your profile page.</small><div class="row-btns"><button class="button button-secondary" data-avatar-upload>${svgi('upload',18)} Upload photo</button><button class="button button-quiet" data-avatar-remove ${state.profile.avatar?'':'disabled'}>Remove</button></div></div></div>
        <div class="photo-item"><div class="ph-prev">${state.settings.emblem?`<img src="${esc(state.settings.emblem)}" alt="">`:'<span class="ph-u">U</span>'}</div><div class="ph-txt"><strong>Dashboard emblem</strong><small>Shown in the centre of the orbit on your dashboard instead of the “U”.</small><div class="row-btns"><button class="button button-secondary" data-emblem-upload>${svgi('upload',18)} Upload image</button><button class="button button-quiet" data-emblem-remove ${state.settings.emblem?'':'disabled'}>Remove</button></div></div></div></div></section>
      <section class="st-card"><h3>Personal profile</h3><p>These details appear on your profile page and dashboard.</p><form id="profileForm" class="form-grid"><div class="form-field"><label>Your name</label><input name="name" value="${esc(state.profile.name)}" required></div><div class="form-field"><label>Degree</label><input name="degree" value="${esc(state.profile.degree)}"></div><div class="form-field full"><label>University</label><input name="university" value="${esc(state.profile.university)}"></div><div class="form-field full"><label>Faculty</label><input name="faculty" value="${esc(state.profile.faculty)}"></div><div class="form-field full"><button class="button button-primary">Save profile</button></div></form></section>
      <section class="st-card"><h3>Start page</h3><p>Choose which page opens when you launch UniDesk.</p><select id="startPage" class="st-select">${[['overview','Dashboard'],['assignments','Assignments'],['calendar','Calendar'],['timetable','Timetable'],['planner','Study Planner'],['notes','My Notes']].map(([v,l])=>`<option value="${v}" ${(state.settings.startPage||'overview')===v?'selected':''}>${l}</option>`).join('')}</select>
        <h3 style="margin-top:22px">Date &amp; time</h3><p>How the clock in the top bar is shown.</p>${sw('clock24','24-hour clock','Show 18:30 instead of 6:30 PM',P.clock24)}${sw('seconds','Show seconds','Display a ticking seconds counter',P.seconds)}</section>
      <section class="st-card wide"><h3>Grading scale</h3><p>Enter your own grade-to-grade-point mapping. Example: A=4.0, B+=3.3, B=3.0. GPA uses only released results with a matching grade and entered credits.</p><div class="form-field"><label>Grade points</label><textarea id="gradeScaleInput" placeholder="A=4.0, A-=3.7, B+=3.3, B=3.0">${esc(Object.entries(state.settings.gradeScale||{}).map(([k,v])=>`${k}=${v}`).join(', '))}</textarea></div><div class="setting-actions" style="margin-top:12px"><button class="button button-secondary" id="saveGradeScale">Save grading scale</button><span class="form-help">Leave blank to disable GPA calculation.</span></div></section></div>`;
    }else if(settingsTab==='Appearance'){
      const pal=A.palette,sw3=pal&&A.bg!=='none'?[getComputedStyle(document.body).getPropertyValue('--accent'),getComputedStyle(document.body).getPropertyValue('--accent-2')]:null;
      body=`<div class="st-grid">
      <section class="st-card"><h3>Theme</h3><p>Pick a look. <b>Auto</b> follows your background image, or your device if there is none.</p><div class="mode-grid">${[['dark','Dark','☾'],['light','Light','☼'],['auto','Auto','◐']].map(([v,l,ic])=>`<button type="button" class="mode-card ${A.mode===v?'on':''}" data-ap-mode="${v}"><span class="mode-prev ${v}"><i></i><i></i><i></i></span><strong>${ic} ${l}</strong></button>`).join('')}</div><p class="st-note">Currently showing <b>${mode}</b> mode.</p></section>
      <section class="st-card"><h3>Accent colour</h3><p>Used for buttons, highlights and charts.</p><div class="swatches"><button type="button" class="swatch auto ${!A.accent?'on':''}" data-ap-accent="" title="Automatic">Auto</button>${ACCENTS.map(c=>`<button type="button" class="swatch ${A.accent===c?'on':''}" style="--c:${c}" data-ap-accent="${c}" title="${c}" aria-label="Accent ${c}"></button>`).join('')}<label class="swatch custom" title="Custom colour"><input type="color" id="customAccent" value="${A.accent||'#6c8cff'}">+</label></div></section>
      <section class="st-card wide"><h3>Background</h3><p>Upload your own image, or pick a preset. UniDesk reads the image’s colours and automatically switches the theme, accent colour and surfaces so everything stays readable.</p>
        <div class="bg-row"><div class="bg-preview" style="${A.bg==='image'&&bgUrl?`background-image:url('${bgUrl}')`:preset?`background:${preset.css}`:''}">${A.bg==='none'?'<span>No background</span>':''}</div>
        <div class="bg-actions"><input type="file" id="bgInput" accept="image/*" hidden><button class="button button-primary" id="bgUpload">${svgi('upload',18)} Upload image</button>${A.bg!=='none'?'<button class="button button-secondary" id="bgRemove">Remove background</button>':''}
        ${sw3?`<div class="pal"><small>Detected colours</small><div><i style="background:${sw3[0]}"></i><i style="background:${sw3[1]}"></i><span>${pal.lum>.5?'Bright':'Dark'} image → ${mode} theme</span></div></div>`:''}</div></div>
        <h4 class="st-sub">Presets</h4><div class="presets">${PRESET_BGS.map(p=>`<button type="button" class="preset ${A.bg===p.id?'on':''}" data-bg-preset="${p.id}" style="background:${p.css}"><span>${p.name}</span></button>`).join('')}</div>
        ${A.bg!=='none'?`<div class="ranges">
          <label class="range-row"><span>Dim / lighten <b class="range-val">${A.dim}%</b></span><input type="range" class="range" min="0" max="90" value="${A.dim}" data-ap-range="dim"></label>
          <label class="range-row"><span>Blur <b class="range-val">${A.blur}px</b></span><input type="range" class="range" min="0" max="24" value="${A.blur}" data-ap-range="blur"></label>
          <label class="range-row"><span>Card opacity <b class="range-val">${A.glass}%</b></span><input type="range" class="range" min="40" max="100" value="${A.glass}" data-ap-range="glass"></label></div>
          ${sw('autoMatch','Match colours to background','Tint the theme and accent from the background’s dominant colour',A.autoMatch)}`:''}
      </section>
      <section class="st-card"><h3>Text &amp; interface size</h3><p>Make everything larger or smaller.</p>${seg('data-scale',[[90,'Small'],[100,'Default'],[112,'Large'],[125,'Extra large']],A.scale)}</section>
      <section class="st-card"><h3>Reset</h3><p>Return theme, accent, background and size to the defaults.</p><button class="button button-quiet" id="resetAppearance">Reset appearance</button></section></div>`;
    }else if(settingsTab==='Preferences'){
      body=`<div class="st-grid"><section class="st-card wide"><h3>Look &amp; feel</h3><p>Theme, background image and the see-through “glass” dashboard. Changes apply instantly.</p>
      ${prow('Theme','Dark, Light, or Auto to match your background.',seg('data-ap-mode',[['dark','Dark'],['light','Light'],['auto','Auto']],A.mode))}
      ${prow('Background','Pick a preset, or use your own image.',seg('data-bg-choice',[['none','None'],...PRESET_BGS.slice(0,4).map(p=>[p.id,p.name]),['image','My image']],A.bg))}
      ${prow('Your own image','Choose any picture from your computer. It stays on this device only.',`<div class="row-btns"><button class="button button-secondary" id="bgUpload">${svgi('upload',18)} Choose image</button><button class="button button-quiet" id="imgDelete" ${(A.hasImage||A.bg==='image')?'':'disabled'}>Remove</button><input type="file" id="bgInput" accept="image/*" hidden></div>`)}
      ${prow('Image dimming','Darken (or lighten) your picture so the text stays easy to read.',`<div class="range-ctl"><input type="range" class="range" min="0" max="90" value="${A.dim}" data-ap-range="dim" ${off}><b class="range-val">${A.dim}%</b></div>`,offCls)}
      ${prow('Glass dashboard','See-through frosted panels over the background image.',`<input type="checkbox" class="switch" data-pref="glassOn" ${A.glassOn!==false?'checked':''}>`)}
      ${prow('Glass blur','How strongly the background is blurred behind the glass boxes.',`<div class="range-ctl"><input type="range" class="range" min="0" max="40" value="${A.gblur}" data-ap-range="gblur" ${off}><b class="range-val">${A.gblur}px</b></div>`,offCls)}
      ${prow('Glass frost','Higher makes the boxes less see-through, like frosted glass.',`<div class="range-ctl"><input type="range" class="range" min="30" max="100" value="${A.glass}" data-ap-range="glass" ${off}><b class="range-val">${A.glass}%</b></div>`,offCls)}
      ${prow('Accent colour','Buttons, highlights and the dashboard banner.',`<div class="swatches sm"><button type="button" class="swatch auto ${!A.accent?'on':''}" data-ap-accent="">Auto</button>${ACCENTS.map(c=>`<button type="button" class="swatch ${A.accent===c?'on':''}" style="--c:${c}" data-ap-accent="${c}" aria-label="Accent ${c}"></button>`).join('')}<label class="swatch custom" title="Custom colour"><input type="color" id="customAccent" value="${A.accent||'#6c8cff'}">+</label></div>`)}
      ${A.bg==='none'?'<p class="st-note">Choose a background to enable dimming, blur and frost.</p>':''}
      </section><section class="st-card"><h3>Reminders</h3><p>Get alerted before countdowns, assignment deadlines and exams. Reminders work while UniDesk is open in a browser tab.</p>
      ${sw('desktop','Desktop notifications','Pop-up alerts from your browser (you will be asked for permission)',getRem().desktop)}
      <h4 class="st-sub">Remind me</h4><div class="seg multi">${REM_LABEL.map(([k,l])=>`<button type="button" class="${getRem().leads.includes(k)?'on':''}" data-rem-lead="${k}">${l}</button>`).join('')}</div>
      <div class="row-btns" style="margin-top:18px"><button class="button button-secondary" id="remTest">Send a test reminder</button></div>
      </section><section class="st-card"><h3>Motion &amp; effects</h3><p>Animations are subtle but you can turn them off any time.</p>${sw('animations','Animations','Moving parts, transitions and chart animations',P.animations)}${sw('particles','Banner particles','Connected dots that follow your pointer on the dashboard',P.particles)}</section>
      <section class="st-card"><h3>Dashboard widgets</h3><p>Choose what appears on your dashboard.</p>${sw('ticker','Module ticker','The scrolling strip of your modules',P.ticker)}${sw('weekStrip','Week ahead','Your week at a glance with tasks per day',P.weekStrip)}</section>
      <section class="st-card wide"><h3>Windows startup</h3><div id="startupBox"></div></section>
      <section class="st-card wide"><h3>PDF viewer</h3>${sw('restoreAuto','Reopen my PDFs automatically','When UniDesk starts, bring back the PDFs that were open last time and your pinned ones. Off: a button offers it instead.',P.restoreAuto)}</section>
      <section class="st-card wide"><h3>PDF viewer shortcuts</h3><div id="scBox"></div></section>
      <section class="st-card wide"><h3>AI assistant (Gemini)</h3><div id="aiBox"></div></section>
      <section class="st-card wide"><h3>Background mode</h3><div id="trayBox"></div></section>
      <section class="st-card wide"><h3>Reset preferences</h3><p>Restore all preferences on this tab to their defaults.</p><button class="button button-quiet" id="resetPrefs">Reset preferences</button></section></div>`;
    }else{
      const arch=state.modules.filter(m=>m.archived);
      body=`<div class="st-grid"><section class="st-card"><h3>Export your workspace</h3><p>Save a full backup (default), or choose only the sections you want to include.</p><div class="setting-actions"><button class="button button-primary" id="exportData">↓ Export data backup</button></div></section>
      <section class="st-card"><h3>Restore a backup</h3><p>Restore everything, or pick what to replace and keep the rest. Export your current workspace first.</p><div class="setting-actions"><button class="button button-secondary" id="importData">↑ Import backup</button><input type="file" id="importInput" accept=".unidesk,.zip,.json,application/zip,application/json" hidden></div></section>
      <section class="st-card wide"><h3>Sync between devices</h3><p>Keep UniDesk the same on your PC and your phone. Everything goes through your own Google Drive, and UniDesk can only see the files it created. UniDesk always asks before moving data, unless you choose automatic sync.</p><div id="syncBox"></div></section>
      <section class="st-card wide"><h3>Google Drive backup</h3><p>Manual backup and restore. UniDesk can only see the files it uploaded. Sign-in data is encrypted by Windows; backup files are not password-protected.</p><div id="driveBox"></div></section>
      <section class="st-card wide"><h3>Automatic backup</h3><p>Full backups on your schedule, only inside your time window. UniDesk must be open. Old backups stay in Drive until you delete them.</p><div id="autoBox"></div></section>
      <section class="st-card"><h3>Archived modules</h3><p>Restore a module to bring it back into the academic year and semester navigation.</p>${arch.length?arch.map(m=>`<div class="list-row"><div class="list-main"><strong>${esc(m.name)}</strong><small>${yearPath(m.year,m.semester)}</small></div><button class="button button-quiet" data-unarchive-module="${m.id}">Restore</button></div>`).join(''):'<span class="form-help">No archived modules.</span>'}</section>
      <section class="st-card"><h3>Data &amp; privacy</h3><p>Your workspace is stored on this computer. It is uploaded only if you connect Google Drive and back it up, manually or on a schedule you set.</p><div class="tag">LOCAL-FIRST MODE</div></section></div>`;
    }
    return `${renderHeading('MAKE IT YOURS','Settings','Personalise your profile, theme, background and preferences.')}<div class="tabs st-tabs">${tabs.map(t=>`<button class="tab-btn ${settingsTab===t?'active':''}" data-st-tab="${t}">${t}</button>`).join('')}</div>${body}`;
  }
  function bindSettings(){
    const R=$('#pageContent');
    bindStartup();bindTray();bindAi();bindShortcuts();
    $$('[data-st-tab]',R).forEach(b=>b.onclick=()=>{settingsTab=b.dataset.stTab;render();});
    $$('[data-ap-mode]',R).forEach(b=>b.onclick=()=>{setAp({mode:b.dataset.apMode},{rerender:true});if(b.dataset.apMode!=='auto')state.settings.theme=b.dataset.apMode;save();});
    $$('[data-ap-accent]',R).forEach(b=>b.onclick=()=>setAp({accent:b.dataset.apAccent||null},{rerender:true}));
    const ca=$('#customAccent',R);if(ca){ca.oninput=()=>setAp({accent:ca.value},{persist:false});ca.onchange=()=>{save();render();};}
    const up=$('#bgUpload',R);if(up)up.onclick=()=>$('#bgInput').click();
    const bi=$('#bgInput',R);if(bi)bi.onchange=()=>{handleBgFile(bi.files[0]);bi.value='';};
    const rm=$('#bgRemove',R);if(rm)rm.onclick=removeBg;
    const idl=$('#imgDelete',R);if(idl)idl.onclick=deleteImage;
    $$('[data-bg-choice]',R).forEach(b=>b.onclick=()=>{const v=b.dataset.bgChoice;if(v==='none')removeBg();else if(v==='image')chooseImage();else pickPreset(v);});
    $$('[data-bg-preset]',R).forEach(b=>b.onclick=()=>pickPreset(b.dataset.bgPreset));
    $$('[data-ap-range]',R).forEach(r=>{r.oninput=()=>{setAp({[r.dataset.apRange]:Number(r.value)},{persist:false});r.parentElement.querySelector('.range-val').textContent=r.value+(['blur','gblur'].includes(r.dataset.apRange)?'px':'%');};r.onchange=save;});
    $$('[data-scale]',R).forEach(b=>b.onclick=()=>setAp({scale:Number(b.dataset.scale)},{rerender:true}));
    const rA=$('#resetAppearance',R);if(rA)rA.onclick=()=>{deleteBlob('app-bg');state.settings.appearance={...APDEF};state.settings.theme='dark';save();loadBgImage().then(render);notifyActivity('settings','Appearance reset','',{key:'appearance-reset'});};
    const rP=$('#resetPrefs',R);if(rP)rP.onclick=()=>{state.settings.prefs={...PFDEF};save();applyAppearance();render();notifyActivity('settings','Preferences reset','',{key:'prefs-reset'});};
    $$('[data-pref]',R).forEach(c=>c.onchange=()=>{const k=c.dataset.pref;if(k==='desktop'){if(c.checked)enableDesktop().then(ok=>{if(!ok)c.checked=false;});else{state.settings.reminders={...getRem(),desktop:false};save();}return;}if(k==='autoMatch'){setAp({autoMatch:c.checked},{rerender:true});return;}if(k==='glassOn'){setAp({glassOn:c.checked});return;}state.settings.prefs={...getPf(),[k]:c.checked};save();applyAppearance();tickClock();});
    $$('[data-rem-lead]',R).forEach(b=>b.onclick=()=>{const R0=getRem(),k=b.dataset.remLead,has=R0.leads.includes(k);state.settings.reminders={...R0,leads:has?R0.leads.filter(x=>x!==k):[...R0.leads,k]};b.classList.toggle('on',!has);save();});
    const rt=$('#remTest',R);if(rt)rt.onclick=()=>notify({key:'test',src:'countdown',title:'Test reminder',moduleId:''},3600000);
    const sp=$('#startPage',R);if(sp)sp.onchange=()=>{state.settings.startPage=sp.value;save();notifyActivity('settings','Start page saved','',{key:'start-page'});};
  }
  $('#profileBtn').onclick=()=>setPage('profile');$('#profileMini').onclick=()=>setPage('profile');

  // ---------- Dashboard effects (count-up, typewriter, particle constellation)
  function startOverviewFx(fresh){
    const cleanups=[],reduce=reduceMotion();
    // count-up numbers (one shared animation loop)
    const counters=[];
    $$('[data-count]').forEach(el=>{const end=Number(el.dataset.count)||0;if(!fresh||reduce||!end){el.textContent=end;return;}el.textContent='0';counters.push([el,end]);});
    if(counters.length){const t0=performance.now(),dur=900;let raf;const step=now=>{const k=Math.min(1,(now-t0)/dur),e=1-Math.pow(1-k,3);for(const [el,end] of counters)el.textContent=Math.round(end*e);if(k<1)raf=requestAnimationFrame(step);};raf=requestAnimationFrame(step);cleanups.push(()=>cancelAnimationFrame(raf));}
    // typewriter tagline
    const tt=$('#typeText');
    if(tt){
      const phrases=['Make every study session count.','Your modules, materials and momentum — together.','Small, focused sessions build big results.','One organised space for your whole degree.'];
      if(reduce){tt.textContent=phrases[0];}
      else{let pi=0,ci=0,del=false,timer;const tick=()=>{const ph=phrases[pi];ci+=del?-1:1;tt.textContent=ph.slice(0,ci);let d=del?24:52;if(!del&&ci===ph.length){d=2400;del=true;}else if(del&&ci===0){del=false;pi=(pi+1)%phrases.length;d=450;}timer=setTimeout(tick,d);};timer=setTimeout(tick,500);cleanups.push(()=>clearTimeout(timer));}
    }
    // particle constellation reacting to the pointer
    const canvas=$('#heroFx');
    if(canvas&&!reduce&&getPf().particles)cleanups.push(mountHeroFx(canvas));
    return ()=>cleanups.forEach(f=>f());
  }
  function enhancePage(){
    const fresh=freshNav;freshNav=false;
    stopFx();stopFx=()=>{};
    bindStudy();
    $('#pageContent').classList.toggle('no-anim',!fresh);
    if(page==='overview')stopFx=startOverviewFx(fresh);
    const sb=$('#sbName');if(sb){sb.textContent=state.profile.name||'Student';$('#sbMeta').textContent=[state.profile.degree,state.profile.faculty].filter(Boolean).join(' · ');}
    $('#sbAvatar').innerHTML=avatarInner();$('#profileBtn').innerHTML=avatarInner();updateCountdowns();updateBell();
    if(page==='settings')bindSettings();if(page==='profile')bindProfile();
  }
  let spotEl=null,spotEv=null,spotRaf=0;
  document.addEventListener('pointermove',e=>{const el=e.target.closest?.('.spot');if(!el)return;spotEl=el;spotEv=e;if(spotRaf)return;spotRaf=requestAnimationFrame(()=>{spotRaf=0;const r=spotEl.getBoundingClientRect();spotEl.style.setProperty('--mx',(spotEv.clientX-r.left)+'px');spotEl.style.setProperty('--my',(spotEv.clientY-r.top)+'px');});},{passive:true});


  // Pause decorative animations while the window is hidden or unfocused (saves CPU/GPU)
  const setIdle=()=>document.body.classList.toggle('app-idle',document.hidden||!document.hasFocus());
  document.addEventListener('visibilitychange',setIdle);window.addEventListener('blur',setIdle);window.addEventListener('focus',setIdle);
  // ---------- Navigation click handler (attached ONCE)
  // Any element with a data-page attribute (sidebar items, "View all" links, dashboard buttons...)
  // opens that page. Using one document-level listener means it keeps working after every
  // re-render and can never be attached twice.
  document.addEventListener('click',e=>{const b=e.target.closest('[data-page]');if(b&&!b.disabled)setPage(b.dataset.page);});

  // ---------- Logo → dashboard
  const goHome=()=>{setPage('overview');};
  $('#brandHome').addEventListener('click',e=>{if(e.target.closest('#sidebarClose,#sidebarCollapse'))return;goHome();});
  $('#brandHome').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();goHome();}});
  $('#quickAdd').onclick=openQuickAdd;
  $('#themeToggle').innerHTML=svgi(state.settings.theme==='light'?'moon':'sun',20);
  document.addEventListener('keydown',e=>{
    if($('.qa-modal')&&/^[1-8]$/.test(e.key)&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();pickQuick(QA[Number(e.key)-1][0]);}
  });



  /* =====================================================================
     v5 — photos, sidebar collapse, countdowns
     ===================================================================== */
  // ---- photo helpers (profile photo + dashboard emblem)
  async function squareDataUrl(file,size,type){
    const bmp=await createImageBitmap(file),s=Math.min(bmp.width,bmp.height),cv=document.createElement('canvas');
    cv.width=cv.height=size;cv.getContext('2d').drawImage(bmp,(bmp.width-s)/2,(bmp.height-s)/2,s,s,0,0,size,size);
    let u=cv.toDataURL(type,.9);if(type==='image/webp'&&!u.startsWith('data:image/webp'))u=cv.toDataURL('image/png');return u;
  }
  const avatarInner=()=>state.profile.avatar?`<img src="${esc(state.profile.avatar)}" alt="">`:esc(initials(state.profile.name));
  $('#avatarInput').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;if(!f.type.startsWith('image/')){toast('Please choose an image file.','error');return;}try{state.profile.avatar=await squareDataUrl(f,320,'image/jpeg');save();render();notifyActivity('profile','Profile photo updated','',{key:'avatar'});}catch(err){toast('Could not use that image.','error');}};
  $('#emblemInput').onchange=async e=>{const f=e.target.files[0];e.target.value='';if(!f)return;if(!f.type.startsWith('image/')){toast('Please choose an image file.','error');return;}try{state.settings.emblem=await squareDataUrl(f,360,'image/webp');save();render();notifyActivity('profile','Dashboard emblem updated','',{key:'emblem'});}catch(err){toast('Could not use that image.','error');}};
  document.addEventListener('click',e=>{
    if(e.target.closest('[data-avatar-upload]'))return $('#avatarInput').click();
    if(e.target.closest('[data-emblem-upload]'))return $('#emblemInput').click();
    if(e.target.closest('[data-avatar-remove]')){delete state.profile.avatar;save();render();return notifyActivity('profile','Profile photo removed','',{key:'avatar-rm'});}
    if(e.target.closest('[data-emblem-remove]')){delete state.settings.emblem;save();render();return notifyActivity('profile','Dashboard emblem removed','',{key:'emblem-rm'});}
  });

  // ---- collapsible sidebar with hover labels
  const navTip=document.createElement('div');navTip.className='nav-tip';$('#sidebar').append(navTip);
  function applySidebar(){document.body.classList.toggle('sb-collapsed',!!state.settings.sidebarCollapsed);const b=$('#sidebarCollapse');if(b){const c=!!state.settings.sidebarCollapsed;b.title=c?'Expand menu (Ctrl+B)':'Collapse menu (Ctrl+B)';b.setAttribute('aria-label',b.title);b.setAttribute('aria-expanded',String(!c));}navTip.classList.remove('show');}
  function toggleSidebar(force){state.settings.sidebarCollapsed=typeof force==='boolean'?force:!state.settings.sidebarCollapsed;save();applySidebar();}
  function showTip(el){
    if(!document.body.classList.contains('sb-collapsed')||window.innerWidth<=760){return;}
    const sb=$('#sidebar'),sr=sb.getBoundingClientRect(),r=el.getBoundingClientRect(),z=(sr.width/sb.offsetWidth)||1;
    navTip.textContent=el.dataset.tip;navTip.style.top=((r.top-sr.top+r.height/2)/z)+'px';navTip.classList.add('show');
  }
  $('#sidebar').addEventListener('mouseover',e=>{const el=e.target.closest('[data-tip]');if(el)showTip(el);else navTip.classList.remove('show');});
  $('#sidebar').addEventListener('mouseleave',()=>navTip.classList.remove('show'));
  $('#sidebar').addEventListener('focusin',e=>{const el=e.target.closest('[data-tip]');if(el)showTip(el);});
  $('#sidebar').addEventListener('focusout',()=>navTip.classList.remove('show'));
  $('.sidebar-scroll').addEventListener('scroll',()=>navTip.classList.remove('show'),{passive:true});
  $('#sidebarCollapse').onclick=e=>{e.stopPropagation();toggleSidebar();};
  document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='b'&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){e.preventDefault();toggleSidebar();}});

  // ---- countdowns: custom + every assignment deadline + exams, all in one live list
  const CD_SRC={countdown:{l:'Countdown'},assignment:{l:'Assignment'},exam:{l:'Exam'},studyTask:{l:'Study task'},event:{l:'Event'},study:{l:'Study session'}};
  let cdFilter='All';
  const cdTarget=it=>new Date(`${it.date}T${it.time||(it.src==='assignment'?'23:59':'00:00')}:00`);
  const cdWhen=it=>`${fmtDate(it.date,{weekday:'long',day:'numeric',month:'short',year:'numeric'})}${it.time?' · '+new Date('2000-01-01T'+it.time).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}):''}`;
  function cdItems(){
    const out=[];
    state.countdowns.forEach(c=>{if(c.date)out.push({key:'c:'+c.id,src:'countdown',id:c.id,title:c.title,date:c.date,time:c.time||'',moduleId:c.moduleId||'',color:c.color||'#7d98ff',note:c.note||''});});
    state.assignments.forEach(a=>{if(a.dueDate&&!['Completed','Submitted'].includes(a.status))out.push({key:'a:'+a.id,src:'assignment',id:a.id,title:a.title,date:a.dueDate,time:'',moduleId:a.moduleId||'',color:'#e7af6b',note:''});});
    state.exams.forEach(e=>{if(e.date)out.push({key:'e:'+e.id,src:'exam',id:e.id,title:e.name,date:e.date,time:e.time||'',moduleId:e.moduleId||'',color:'#b194ff',note:''});});
    taskList().filter(t=>t.deadline&&!t.completed).forEach(t=>out.push({key:'t:'+t.id,src:'studyTask',id:t.id,title:t.title,date:t.deadline,time:'23:59',moduleId:t.moduleId,color:'var(--accent)',note:t.notes||''}));
    state.events.filter(t=>t.date).forEach(t=>out.push({key:'v:'+t.id,src:'event',id:t.id,title:t.title,date:t.date,time:t.startTime||'',moduleId:t.moduleId,color:'var(--accent)',note:t.description||''}));
    state.sessions.filter(t=>t.date&&!t.completed).forEach(t=>out.push({key:'s:'+t.id,src:'study',id:t.id,title:t.title,date:t.date,time:t.startTime||'',moduleId:t.moduleId,color:'var(--accent)',note:t.notes||''}));
    return out;
  }
  function cdSplit(items){const now=Date.now(),t=i=>cdTarget(i).getTime();return{up:items.filter(i=>t(i)>=now).sort((a,b)=>t(a)-t(b)),past:items.filter(i=>t(i)<now).sort((a,b)=>t(b)-t(a))};}
  const modChip=it=>{const m=it.moduleId&&moduleById(it.moduleId);return m?`<span class="cd-mod" style="--m:${esc(m.color||'#7d98ff')}">${esc(m.name)}</span>`:'<span class="cd-mod common">Common</span>';};
  function cdBoxes(){return [['d','DAYS'],['h','HRS'],['m','MIN'],['s','SEC']].map(([u,l])=>`<div class="cd-box"><strong data-u="${u}">00</strong><small>${l}</small></div>`).join('');}
  function cdCard(it,mode){
    const mini=mode==='mini',feat=mode==='feature';
    const acts=mini?'':it.src==='countdown'?`<button data-cd-edit="countdown:${it.id}" title="Edit" aria-label="Edit countdown">${svgi('edit',17)}</button><button data-delete="countdown:${it.id}" title="Delete" aria-label="Delete countdown">${svgi('trash',17)}</button>`:it.src==='assignment'?`<button data-cd-done="${it.id}" title="Mark as done" aria-label="Mark assignment as done">${svgi('check',17)}</button><button data-cd-edit="assignment:${it.id}" title="Edit assignment" aria-label="Edit assignment">${svgi('edit',17)}</button>`:`<button data-cd-edit="${it.src}:${it.id}" title="Edit ${it.src}" aria-label="Edit ${it.src}">${svgi('edit',17)}</button>`;
    return `<article class="cd-card spot ${mini?'mini':''} ${feat?'feature':''}" style="--c:${esc(it.color)}" data-cd="${cdTarget(it).getTime()}"><div class="cd-head"><div class="cd-title"><div class="cd-tags"><span class="cd-src">${CD_SRC[it.src].l}</span>${modChip(it)}${feat?'<span class="cd-next">NEXT UP</span>':''}</div><h3>${esc(it.title)}</h3><small>${cdWhen(it)}</small></div>${acts?`<div class="cd-actions">${acts}</div>`:''}</div><div class="cd-boxes">${cdBoxes()}</div><div class="cd-foot" data-u="foot">&nbsp;</div><button class="button button-secondary cd-go" data-cd-go="${it.src}:${it.id}">Open ${it.src==='assignment'?'assignment':it.src==='exam'?'exam':it.src==='studyTask'?'task':it.src==='study'?'session':'event'} ↗</button>${!mini&&it.note?`<p class="cd-note">${esc(it.note)}</p>`:''}</article>`;
  }
  function cdFiltered(items){return items.filter(i=>cdFilter==='All'||(cdFilter==='Custom'&&i.src==='countdown')||(cdFilter==='Assignments'&&i.src==='assignment')||(cdFilter==='Exams'&&i.src==='exam')||(cdFilter==='Common'&&!i.moduleId));}
  function cdGrid(items,empty){
    const {up,past}=cdSplit(items);
    if(!up.length&&!past.length)return empty;
    return `${up.length?`<div class="cd-grid">${up.map((i,k)=>cdCard(i,k===0?'feature':'')).join('')}</div>`:'<p class="p-hint" style="margin:0 0 18px">Nothing coming up — you are all caught up.</p>'}${past.length?`<h2 class="cd-sub">Passed &amp; overdue</h2><div class="cd-grid past">${past.map(i=>cdCard(i)).join('')}</div>`:''}`;
  }
  function renderCountdowns(){
    const all=cdItems(),{up}=cdSplit(all),week=up.filter(i=>cdTarget(i)-Date.now()<7*864e5).length;
    const chips=['All','Custom','Assignments','Exams','Common'];
    return `${renderHeading('COUNT THE DAYS','Countdowns','Every countdown, assignment deadline and exam across all your modules — soonest first.',`<button class="button button-primary" data-add="countdown" data-module-id="">${svgi('plus',18)} New countdown</button>`)}
    <div class="cd-stats"><span><b>${up.length}</b> upcoming</span><span><b>${week}</b> in the next 7 days</span><span><b>${state.countdowns.filter(c=>!c.moduleId).length}</b> common</span></div>
    <div class="filter-row cd-filters">${scopeSelect('countdowns')}${chips.map(c=>`<button class="filter-chip ${cdFilter===c?'active':''}" data-cd-filter="${c}">${c}</button>`).join('')}</div>
    ${cdGrid(scoped('countdowns',cdFiltered(all)),`<div class="empty-card"><div><div class="empty-symbol">${svgi('timer',22)}</div><h3>Nothing to count down to</h3><p>Add a countdown for an exam, results day or any event. Assignments with deadlines appear here automatically.</p><button class="button button-primary" data-add="countdown" data-module-id="">${svgi('plus',18)} Start a countdown</button></div></div>`)}`;
  }
  function renderModuleCountdowns(m){
    const items=cdItems().filter(i=>i.moduleId===m.id);
    return `<div class="cd-module-head"><div><div class="panel-title">Countdowns for ${esc(m.name)}</div><div class="panel-subtitle">Your own countdowns plus this module’s assignment deadlines and exams.</div></div><button class="button button-primary" data-add="countdown" data-module-id="${m.id}">${svgi('plus',18)} New countdown</button></div>${cdGrid(items,`<div class="empty-card"><div><div class="empty-symbol">${svgi('timer',22)}</div><h3>No countdowns for this module yet</h3><p>Add one for a test, practical or presentation. Assignment deadlines added to this module appear here automatically.</p><button class="button button-primary" data-add="countdown" data-module-id="${m.id}">${svgi('plus',18)} Start a countdown</button></div></div>`)}`;
  }
  function renderCountdownPanel(){
    const up=cdSplit(cdItems()).up.slice(0,3);
    return `<section class="panel spot reveal" style="--i:7;margin-top:16px"><div class="panel-head"><div><div class="panel-title">Countdowns</div><div class="panel-subtitle">What is coming up next, across every module</div></div><button class="text-link" data-page="countdowns">All countdowns ↗</button></div>${up.length?`<div class="cd-minis">${up.map(i=>cdCard(i,'mini')).join('')}</div>`:emptyState('No countdowns running','Add a countdown, or an assignment with a deadline, and it shows up here.',`<button class="button button-secondary" data-add="countdown" data-module-id="">＋ New countdown</button>`)}</section>`;
  }
  const relText=ms=>{const a=Math.abs(ms),m=Math.round(a/60000),h=Math.round(m/60),d=Math.round(m/1440);const s=m<1?'under a minute':m<60?`${m} min`:m<1440?`${h} hr${h===1?'':'s'}`:`${d} day${d===1?'':'s'}`;return ms>=0?`in ${s}`:`${s} ago`;};
  function heroNextHtml(){
    const n=cdSplit(cdItems()).up[0];if(!n)return '<small>NEXT UP</small><strong>All clear</strong><span>Nothing coming up</span>';
    const m=n.moduleId&&moduleById(n.moduleId);const t=n.title.length>22?n.title.slice(0,21)+'…':n.title;
    return `<small>NEXT UP</small><strong>${esc(t)}</strong><span>${esc(m?m.name:'Common')} · ${relText(cdTarget(n)-Date.now())}</span><button class="button button-secondary" data-cd-go="${n.src}:${n.id}">Open ${n.src==='assignment'?'assignment':n.src==='exam'?'exam':'event'} ↗</button>`;
  }
  function updateCountdowns(){
    const now=Date.now(),p=n=>String(n).padStart(2,'0');
    $$('[data-cd]').forEach(el=>{
      const t=Number(el.dataset.cd),diff=t-now,set=(u,v)=>{const n=el.querySelector(`[data-u="${u}"]`);if(n&&n.textContent!==v)n.textContent=v;};
      if(diff>0){const s=Math.floor(diff/1000);set('d',p(Math.floor(s/86400)));set('h',p(Math.floor(s%86400/3600)));set('m',p(Math.floor(s%3600/60)));set('s',p(s%60));el.classList.remove('passed');}
      else{['d','h','m','s'].forEach(u=>set(u,'00'));el.classList.add('passed');}
      const tg=new Date(t),a=new Date(tg.getFullYear(),tg.getMonth(),tg.getDate()),n0=new Date(),b=new Date(n0.getFullYear(),n0.getMonth(),n0.getDate()),days=Math.round((a-b)/864e5);
      const isA=el.querySelector('.cd-src')?.textContent==='Assignment';
      const foot=diff>0?(days===0?(isA?'Due today':'Arrives today'):days===1?(isA?'Due tomorrow':'Arrives tomorrow'):`${isA?'Due':'Arrives'} in ${days} days`):(days===0?(isA?'Deadline passed today':'Arrived today'):days===-1?(isA?'Overdue since yesterday':'Passed yesterday'):`${isA?'Overdue by':'Passed'} ${-days} days${isA?'':' ago'}`);
      set('foot',foot);
    });
  }
  setInterval(updateCountdowns,1000);

  // ---- reminders: in-app alerts, desktop notifications and the bell
  const REM_LEADS={'10m':600000,'1h':3600000,'1d':86400000,'1w':604800000,'0':0};
  const REM_LABEL=[['1w','1 week before'],['1d','1 day before'],['1h','1 hour before'],['10m','10 minutes before'],['0','When it arrives']];
  const getRem=()=>({desktop:false,leads:['1d','1h','0'],...(state.settings.reminders||{})});
  function notify(it,diff){
    const m=it.moduleId&&moduleById(it.moduleId),msg=diff<=0?`${it.title} has arrived`:`${it.title} — ${relText(diff)}`;
    toast(`🔔 ${msg}`);
    if(getRem().desktop&&'Notification' in window&&Notification.permission==='granted'){try{new Notification(`UniDesk · ${CD_SRC[it.src].l}`,{body:`${msg}\n${m?m.name:'Common'}${noteSuffix(it.key)}`,tag:it.key,icon:document.querySelector('link[rel=icon]')?.href});}catch(e){}}
    updateBell();
  }
  function checkReminders(){
    const R=getRem(),now=Date.now(),s=state.settings;s.remSeen=s.remSeen||{};s.remFired=s.remFired||{};let dirty=false;
    const leads=R.leads.filter(k=>k in REM_LEADS).map(k=>[k,REM_LEADS[k]]);
    cdItems().forEach(it=>{
      if(it.src==='exam'&&state.exams.some(x=>x.id===it.id&&x.source==='timetable'))return; // v8: handled by exam-rules reminders
      const t=cdTarget(it).getTime();if(t<now-3600000)return;
      const id=scheduleKey(it); // editing the date or time starts a fresh schedule
      if(!s.remSeen[id]){s.remSeen[id]=1;leads.forEach(([k,ms])=>{if(t-ms<=now)s.remFired[id+'|'+k]=1;});dirty=true;return;}
      const due=leads.filter(([k,ms])=>t-ms<=now&&!s.remFired[id+'|'+k]);
      if(due.length){due.forEach(([k])=>{s.remFired[id+'|'+k]=1;});notify(it,t-now);dirty=true;}
    });
    if(dirty)save();
  }
  setInterval(checkReminders,20000);
  const notifPanel=document.createElement('div');notifPanel.className='notif-panel';notifPanel.id='notifPanel';notifPanel.hidden=true;document.body.append(notifPanel);
  function reminderList(){const now=Date.now();return cdItems().map(it=>({it,t:cdTarget(it).getTime()})).filter(x=>(x.t>=now&&x.t-now<=7*864e5)||(x.it.src==='assignment'&&x.t<now)).sort((a,b)=>a.t-b.t).slice(0,10);}
  function updateBell(){const now=Date.now(),n=reminderList().filter(x=>x.t-now<864e5).length,dot=$('#notificationsBtn i');if(dot){dot.style.display=n?'':'none';}$('#notificationsBtn').title=n?`${n} reminder${n>1?'s':''} due soon`:'No urgent reminders';}
  function renderNotifPanel(){
    const now=Date.now(),list=reminderList(),canAsk='Notification' in window&&Notification.permission==='default'&&!getRem().desktop;
    notifPanel.innerHTML=`<div class="np-head"><strong>Reminders</strong><button class="icon-btn" data-np-close aria-label="Close">${svgi('x',18)}</button></div><div class="np-list">${list.length?list.map(({it,t})=>`<div class="np-item"><button class="np-row ${t<now?'late':t-now<864e5?'soon':''}" data-np-go="${it.src}"><i style="background:${esc(it.color)}"></i><span class="np-txt"><strong>${esc(it.title)}</strong><small>${CD_SRC[it.src].l} · ${it.moduleId&&moduleById(it.moduleId)?esc(moduleName(it.moduleId)):'Common'}</small></span><span class="np-when">${t<now?(it.src==='assignment'?'Overdue':'Passed'):relText(t-now)}</span></button>${noteBlock(it.key,it.title)}</div>`).join(''):'<p class="np-empty">You’re all caught up — nothing due in the next 7 days.</p>'}</div><div class="np-foot">${canAsk?'<button class="button button-secondary" data-np-enable>Turn on desktop alerts</button>':''}<button class="text-link" data-np-rem>Reminders ↗</button><button class="text-link" data-np-all>Countdowns ↗</button></div>`;
  }
  function toggleNotif(force){const open=typeof force==='boolean'?force:notifPanel.hidden;if(open){renderNotifPanel();notifPanel.hidden=false;}else notifPanel.hidden=true;}
  notifPanel.addEventListener('click',e=>{
    if(e.target.closest('[data-np-close]'))return toggleNotif(false);
    if(e.target.closest('[data-np-all]')){toggleNotif(false);return setPage('countdowns');}
    if(e.target.closest('[data-np-rem]')){toggleNotif(false);return setPage('reminders');}
    const g=e.target.closest('[data-np-go]');if(g){toggleNotif(false);return setPage(g.dataset.npGo==='assignment'?'assignments':g.dataset.npGo==='exam'?'exams':'countdowns');}
    if(e.target.closest('[data-np-enable]'))enableDesktop().then(()=>renderNotifPanel());
  });
  document.addEventListener('click',e=>{if(!notifPanel.hidden&&!e.target.closest('#notifPanel,#notificationsBtn'))toggleNotif(false);});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!notifPanel.hidden)toggleNotif(false);});
  $('#notificationsBtn').onclick=e=>{e.stopPropagation();toggleNotif();};
  async function enableDesktop(){
    if(!('Notification' in window)){toast('This browser does not support desktop notifications.','error');return false;}
    let p=Notification.permission;if(p==='default')p=await Notification.requestPermission();
    if(p==='granted'){state.settings.reminders={...getRem(),desktop:true};save();toast('Desktop alerts are on');return true;}
    state.settings.reminders={...getRem(),desktop:false};save();toast('Desktop alerts were blocked — allow notifications for this site in your browser.','error');return false;
  }


  /* =====================================================================
     EXAM TIMETABLE  +  NOTIFICATIONS & REMINDERS                (added in v8)
     ---------------------------------------------------------------------
     WHAT THIS BLOCK DOES, in the order it appears
       1. Alarm SOUND engine      built-in tones + the student's own audio file
       2. ALERT engine            one place that shows a toast, a Windows
                                  notification, plays the sound and logs it
       3. EXAM TIMETABLE          upload a PDF -> analyse -> list of exams ->
                                  per-exam toggle ("I sit this exam")
       4. Exams page tabs         "Results" (the old page) | "Timetable" (new)
       5. Notifications & Reminders page (alarms, sound, exam reminders, log)
       6. The scheduler           runs every 15 s and fires what is due

     WHERE THE DATA LIVES  (everything is saved in `state`, so the existing
     backup/restore already carries it):
       state.examTimetable   { fileId, fileName, pages, uploadedAt, entries[], warnings[] }
       state.alarms          [{ id, title, time, date, repeat[], enabled, note }]
       state.alertLog        the last 50 alerts (newest first)
       state.settings.alarm        { sound, volume, customName }
       state.settings.examRem      { enabled, sound, leads{}, customLeads[{id,amount,unit,enabled}] }
                                   (customLeads = how EARLY to remind; the alarm sound has its own settings above)
       state.settings.alertFired   keys of alerts already shown (so none repeat)
       state.settings.alarmSnooze  { alarmId: timestamp } snoozed alarms
       IndexedDB blobs       'timetable-pdf' (the PDF) and 'alarm-sound' (the
                             custom sound) - allLocalBlobs() in the backup code
                             already exports every blob, so nothing else is needed.

     PURE LOGIC LIVES IN SEPARATE FILES (easy to test and change):
       timetable-parser.js   PDF text -> exam entries
       exam-rules.js         exam status, "all exams over", reminder plan
       alarm-rules.js        when does an alarm ring
       pdf-reader.js         reads the PDF with the bundled pdf.js
     ===================================================================== */

  const TT_BLOB_ID = 'timetable-pdf';     // IndexedDB id of the uploaded timetable PDF
  const ALARM_BLOB_ID = 'alarm-sound';    // IndexedDB id of the custom alarm sound
  const NOTIF_BLOB_ID = 'notif-sound';    // IndexedDB id of the custom NOTIFICATION sound (never used by alarms)
  let ttBusy = '';                        // message shown while a PDF is being analysed
  let ttError = '';                       // last import error (shown on the Timetable tab)
  let ttShowAll = false;                  // false = only subjects that match the student's modules; true = every subject in the PDF
  let planAll = false;                    // true = list every upcoming exam reminder
  let ttQuery = '';                       // text typed in the search box of the Timetable tab

  /* ---------- tiny accessors with safe defaults ---------- */
  const ttEntries = () => state.examTimetable?.entries || [];
  /* ---------- personal notes on notifications ---------- */
  const noteBlock = (ref, label) => {
    const text = getNote(state, ref), attrs = `type="button" data-note="${esc(ref)}" data-note-label="${esc(label)}"`;
    return text ? `<button ${attrs} class="note-view" title="View or edit note">📝 <span>${esc(text)}</span></button>`
      : `<button ${attrs} class="text-link note-add">＋ Add note</button>`;
  };
  /** Shown after a desktop notification's own text. */
  const noteSuffix = (ref) => { const t = ref ? getNote(state, ref) : ''; return t ? `\n📝 ${t.length > 140 ? t.slice(0, 139) + '…' : t}` : ''; };
  function openNote(ref, label) {
    const text = getNote(state, ref);
    showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>${text ? 'Note' : 'Add a note'}</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div>
      <form id="noteForm"><div class="modal-body"><div class="form-field full"><label for="noteText">${esc(label)}</label><textarea id="noteText" class="note-input" rows="8" maxlength="${MAX_NOTE}" placeholder="Write anything you want to remember…">${esc(text)}</textarea></div></div>
      <div class="modal-foot">${text ? '<button type="button" class="button button-danger" id="noteClear" style="margin-right:auto">Clear note</button>' : ''}<button type="button" class="button button-quiet" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Save</button></div></form></div>`);
    $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
    const finish = (value, message) => { setNote(state, ref, value); save(); closeModal(); render(); notifyActivity('notes', message, actClip(label), { key: 'rnote:' + ref }); };
    if (text) $('#noteClear').onclick = () => finish('', 'Note cleared');
    $('#noteForm').onsubmit = (e) => { e.preventDefault(); finish($('#noteText').value, 'Note saved'); };
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-note]'); if (!b) return;
    e.stopPropagation(); notifPanel.hidden = true; openNote(b.dataset.note, b.dataset.noteLabel);
  }, true);

  const getAlarmCfg = () => ({ sound: 'chime', volume: 0.8, customName: '', ...(state.settings.alarm || {}) });
  const getExamRem = () => { const raw = state.settings.examRem || {}; return { enabled: true, sound: true, ...raw, leads: { ...defaultExamLeads(), ...(raw.leads || {}) }, customLeads: normalizeCustomLeads(raw.customLeads) }; };
  /** Every automatic exam reminder for the current timetable and reminder settings. */
  const examPlanNow = (R = getExamRem()) => examReminderPlan(ttEntries(), R.leads, R.customLeads);
  /** Keep the "already shown" list small (newest 400 entries). */
  const pruneFired = (fired) => { const keys = Object.keys(fired); if (keys.length > 400) keys.sort((a, b) => fired[a] - fired[b]).slice(0, keys.length - 400).forEach((k) => delete fired[k]); };
  /**
   * Call after ANY change to the exam reminder settings. The upcoming list is always recalculated from the
   * settings, so the only thing to do here is make sure a reminder whose time has ALREADY passed does not
   * ring just because it was switched on, added or edited a moment ago. Upcoming ones stay untouched.
   */
  function settleExamReminders() {
    const fired = (state.settings.alertFired = state.settings.alertFired || {});
    settlePastReminders(examPlanNow(), fired, Date.now());
    pruneFired(fired);
  }
  /** Save a change to the exam reminder settings, then recalculate. */
  function updateExamRem(patch) { state.settings.examRem = { ...getExamRem(), ...patch }; settleExamReminders(); save(); render(); }
  const clock12 = (hhmm) => (hhmm ? new Date(`2000-01-01T${hhmm}:00`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '—');
  const bytesText = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const stamp = (ms) => new Date(ms).toLocaleString('en-US', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  /* =====================================================================
     1. SOUND ENGINE
     Built-in sounds are SYNTHESISED with the Web Audio API (no audio files
     to ship). A custom sound is an audio file the student picked; it is kept
     in IndexedDB under ALARM_BLOB_ID.
     ===================================================================== */
  let audioCtx = null;
  const liveSounds = new Set();           // handles of sounds that are playing, so they can all be stopped

  /** One shared AudioContext (browsers allow only a few). */
  function getAudioCtx() {
    if (!audioCtx) { const A = window.AudioContext || window.webkitAudioContext; if (!A) return null; audioCtx = new A(); }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  /** Schedule one soft note: quick fade-in, slow fade-out. */
  function tone(ctx, out, { freq, start, dur, type = 'sine', gain = 0.25 }) {
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type; osc.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g); g.connect(out);
    osc.start(start); osc.stop(start + dur + 0.05);
  }

  /** The built-in sounds. Each function schedules ONE cycle and returns its length in seconds. */
  const SOUND_PATTERNS = {
    chime:   (c, o, t) => { [[880, 0], [1318.5, 0.28], [1760, 0.56]].forEach(([f, d]) => tone(c, o, { freq: f, start: t + d, dur: 0.9, gain: 0.28 })); return 1.7; },
    bell:    (c, o, t) => { [1, 2.76, 5.4].forEach((m, i) => tone(c, o, { freq: 523 * m, start: t, dur: 2.2, gain: 0.22 / (i + 1) })); return 2.4; },
    digital: (c, o, t) => { for (let i = 0; i < 4; i++) tone(c, o, { freq: 1000, start: t + i * 0.22, dur: 0.12, type: 'square', gain: 0.12 }); return 1.2; },
    soft:    (c, o, t) => { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, o, { freq: f, start: t + i * 0.22, dur: 0.8, gain: 0.22 })); return 1.8; },
  };
  const SOUND_NAMES = [['chime', 'Chime'], ['bell', 'Bell'], ['digital', 'Digital alarm'], ['soft', 'Soft arpeggio']];

  /**
   * Start a sound. Returns a handle with .stop().
   * @param {object} o
   * @param {boolean} [o.loop]    repeat until stopped (alarms) or play once (notifications/preview)
   * @param {string}  [o.sound]   override: a built-in name or 'custom' (default = the saved setting)
   * @param {number}  [o.volume]  override volume 0..1
   */
  async function startSound({ loop = false, sound, volume, plays, onEnd } = {}) {
    const cfg = getAlarmCfg(), which = sound || cfg.sound, vol = volume ?? cfg.volume;
    const handle = { stopped: false, stop() {} };
    // --- the student's own file ---------------------------------------
    if (which === 'custom') {
      let blob = null;
      try { blob = await getBlob(ALARM_BLOB_ID); } catch (e) { /* fall back to the chime below */ }
      if (blob) {
        const url = URL.createObjectURL(blob), audio = new Audio(url);
        audio.loop = loop; audio.volume = vol;
        let cap = 0;
        handle.stop = () => { handle.stopped = true; clearTimeout(cap); audio.pause(); URL.revokeObjectURL(url); liveSounds.delete(handle); };
        audio.addEventListener('ended', () => { if (!loop) { handle.stop(); onEnd?.(); } });
        if (!loop) cap = setTimeout(() => { handle.stop(); onEnd?.(); }, 15000);          // a one-shot never plays longer than 15 s
        audio.play().catch(() => { handle.stop(); startSound({ loop, sound: 'chime', volume: vol }); });
        liveSounds.add(handle);
        return handle;
      }
    }
    // --- built-in synthesised sound -----------------------------------
    const ctx = getAudioCtx();
    if (!ctx) return handle;
    const out = ctx.createGain(); out.gain.value = vol; out.connect(ctx.destination);
    const pattern = SOUND_PATTERNS[which] || SOUND_PATTERNS.chime;
    let timer = 0;
    let left = plays ?? (loop ? Infinity : 1);
    const cycle = () => {
      if (handle.stopped) return;
      const seconds = pattern(ctx, out, ctx.currentTime + 0.02), more = --left > 0;
      timer = setTimeout(more ? cycle : () => { handle.stop(); onEnd?.(); }, (seconds + (more ? 0.5 : 0)) * 1000);
    };
    handle.stop = () => { handle.stopped = true; clearTimeout(timer); try { out.disconnect(); } catch (e) { /* already gone */ } liveSounds.delete(handle); };
    liveSounds.add(handle);
    cycle();
    return handle;
  }
  const stopAllSounds = () => [...liveSounds].forEach((h) => h.stop());

  /* ---------- per-reminder audio ----------
     Extra tracks live in IndexedDB as 'track-<id>' (so backups include them);
     state.audioTracks keeps their names. */
  const audioTracks = () => state.audioTracks || [];
  const trackBlobId = (key) => (key === 'custom' ? ALARM_BLOB_ID : `track-${key.slice(6)}`);
  const isFileSound = (key) => key === 'custom' || key.startsWith('track:');
  function soundChoices() {
    const cfg = getAlarmCfg();
    return [{ key: 'default', label: 'App alarm sound (default)' },
      ...SOUND_NAMES.map(([key, label]) => ({ key, label })),
      ...(cfg.customName ? [{ key: 'custom', label: cfg.customName, file: true }] : []),
      ...audioTracks().map((t) => ({ key: `track:${t.id}`, label: t.name, file: true }))];
  }
  async function loadSound(key) {
    const blob = await getBlob(trackBlobId(key));
    if (!blob) throw new Error('Audio file is missing');
    return blob;
  }
  async function importTrack(file) {
    if (file.size > MAX_TRACK_BYTES) { toast('That file is larger than 12 MB.', 'error'); return null; }
    const ctx = getAudioCtx();
    let buffer;
    try { buffer = await decodeAudio(ctx, file); } catch (e) { toast('This audio file cannot be played. Try an MP3 or WAV file.', 'error'); return null; }
    if (buffer.duration > 20 * 60) { toast('Please choose a track shorter than 20 minutes.', 'error'); return null; }
    const id = uid();
    try {
      await putBlob(`track-${id}`, file);
    } catch (e) { toast('Could not save this file. Storage may be full.', 'error'); return null; }
    state.audioTracks = [...audioTracks(), { id, name: file.name, size: file.size }];
    save(); toast(`“${file.name}” added`);
    return `track:${id}`;
  }
  async function removeTrack(key) {
    await deleteBlob(trackBlobId(key));
    state.audioTracks = audioTracks().filter((t) => `track:${t.id}` !== key);
    save(); toast('Track removed. Reminders that used it will ring with Chime.');
  }

  /** Ring one reminder with its own settings. Returns a handle with .stop() straight away. */
  function startAlarmSound(alarm) {
    const cfg = getAlarmCfg(), audio = resolveAudio(alarm.audio, cfg);
    const { plays, deadline } = playPlan(audio, alarm.time, Date.now());
    const key = audio.sound;
    let inner = null, watch = 0;
    const handle = { stopped: false, stop() { handle.stopped = true; clearInterval(watch); inner?.stop(); liveSounds.delete(handle); } };
    liveSounds.add(handle);
    if (deadline) watch = setInterval(() => { if (Date.now() >= deadline) handle.stop(); }, 500);
    (async () => {
      let buffer = null;
      if (isFileSound(key)) {
        try { buffer = await decodeAudio(getAudioCtx(), await loadSound(key)); }
        catch (e) { if (!handle.stopped) toast('The reminder sound is missing or unsupported, so Chime is playing.', 'error'); }
      }
      if (handle.stopped) return;
      if (buffer) {
        inner = playSection(getAudioCtx(), buffer, { start: audio.start, end: audio.end, plays, volume: cfg.volume, onEnd: () => handle.stop() });
        return;
      }
      inner = await startSound({ sound: isFileSound(key) ? 'chime' : key, plays, onEnd: () => handle.stop() });
      if (handle.stopped) inner.stop();
    })().catch((e) => { console.warn(e); handle.stop(); });
    return handle;
  }

  /** One play of the card's sound and section. Without a chosen section it stops after 15 s. */
  function playShort(which) {
    const cfg = getAlarmCfg(), sound = which || cfg.sound;
    const handle = startAlarmSound({ audio: { ...(sound === cfg.sound ? cfg.audio : {}), sound: sound === cfg.sound ? 'default' : sound, mode: 'once' } });
    const { start, end } = resolveAudio(null, cfg);
    if (sound !== cfg.sound || (!start && !end)) setTimeout(() => handle.stop(), 15000);
    return handle;
  }

  /** Preview button: click once to hear a sound, click again to stop it. */
  let previewHandle = null, previewWhich = '';
  async function togglePreview(which) {
    const wasThis = previewWhich === which && previewHandle && !previewHandle.stopped;
    if (previewHandle) previewHandle.stop();
    previewHandle = null; previewWhich = '';
    $$('[data-snd-play]').forEach((b) => b.classList.remove('playing'));
    if (wasThis) return;
    previewHandle = isFileSound(which) ? playShort(which) : await startSound({ loop: false, sound: which });
    previewWhich = which;
    $$(`[data-snd-play="${which}"]`).forEach((b) => b.classList.add('playing'));
    const mine = previewHandle;
    const watch = setInterval(() => {
      if (!mine.stopped) return;
      clearInterval(watch);
      if (previewHandle === mine) { previewWhich = ''; $$('[data-snd-play]').forEach((b) => b.classList.remove('playing')); }
    }, 300);
  }

  /** Save a sound file the student chose from their device. */
  async function importAlarmSound(file) {
    if (!file) return;
    const okType = file.type.startsWith('audio/') || /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/i.test(file.name);
    if (!okType) { toast('Please choose an audio file (MP3, WAV, OGG, M4A…).', 'error'); return; }
    if (file.size > 12 * 1024 * 1024) { toast('That sound is larger than 12 MB. Please choose a shorter one.', 'error'); return; }
    // Check the browser can really play it before we keep it.
    const url = URL.createObjectURL(file);
    const playable = await new Promise((resolve) => {
      const a = new Audio(); const done = (ok) => { clearTimeout(t); resolve(ok); };
      const t = setTimeout(() => done(false), 6000);
      a.addEventListener('loadedmetadata', () => done(true)); a.addEventListener('error', () => done(false));
      a.src = url;
    });
    URL.revokeObjectURL(url);
    if (!playable) { toast('This audio file cannot be played. Try an MP3 or WAV file.', 'error'); return; }
    await putBlob(ALARM_BLOB_ID, file);                              // saved in IndexedDB -> included in backups
    state.settings.alarm = { ...getAlarmCfg(), sound: 'custom', customName: file.name, customSize: file.size };
    save(); render();
    toast(`“${file.name}” is now your alarm sound`);
  }
  async function removeAlarmSound() {
    try { await deleteBlob(ALARM_BLOB_ID); } catch (e) { /* ignore */ }
    state.settings.alarm = { ...getAlarmCfg(), sound: 'chime', customName: '', customSize: 0 };
    save(); render(); toast('Custom sound removed');
  }

  /* =====================================================================
     NOTIFICATION SOUND  (separate from the alarm sound and alarm tracks)
     Used by exam reminders, the test notification and - if switched on -
     app activity pop-ups. Alarms keep using startSound()/startAlarmSound().
       state.settings.notifSound  { enabled, sound, volume, activity, customName, customSize }
       IndexedDB 'notif-sound'    the student's own file (included in backups)
     Windows notifications are always created silent, so this is the only sound.
     ===================================================================== */
  const getNotifSound = () => normalizeNotifSound(state.settings.notifSound);
  let lastNotifSoundAt = 0;
  let nPreviewHandle = null, nPreviewWhich = '';

  /** Short built-in notification sounds. Each schedules ONE play and returns its length in seconds. */
  const NOTIF_PATTERNS = {
    ping:  (c, o, t) => { tone(c, o, { freq: 1568, start: t, dur: 0.5, gain: 0.26 }); tone(c, o, { freq: 2093, start: t + 0.09, dur: 0.45, gain: 0.2 }); return 0.7; },
    pop:   (c, o, t) => { const osc = c.createOscillator(), g = c.createGain(); osc.type = 'sine'; osc.frequency.setValueAtTime(700, t); osc.frequency.exponentialRampToValueAtTime(160, t + 0.09); g.gain.setValueAtTime(0.4, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16); osc.connect(g); g.connect(o); osc.start(t); osc.stop(t + 0.2); return 0.25; },
    glass: (c, o, t) => { tone(c, o, { freq: 2637, start: t, dur: 0.45, gain: 0.22 }); tone(c, o, { freq: 3951, start: t, dur: 0.3, gain: 0.08 }); return 0.55; },
    drop:  (c, o, t) => { [[1200, 500, 0], [900, 420, 0.22]].forEach(([f0, f1, d]) => { const osc = c.createOscillator(), g = c.createGain(); osc.type = 'sine'; osc.frequency.setValueAtTime(f0, t + d); osc.frequency.exponentialRampToValueAtTime(f1, t + d + 0.16); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(d ? 0.14 : 0.28, t + d + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.2); osc.connect(g); g.connect(o); osc.start(t + d); osc.stop(t + d + 0.25); }); return 0.5; },
    knock: (c, o, t) => { [0, 0.17].forEach((d) => tone(c, o, { freq: 196, start: t + d, dur: 0.13, type: 'triangle', gain: 0.4 })); return 0.4; },
  };

  /** Play one notification sound. Returns a handle with .stop() (never loops). */
  async function startNotifSound({ sound, volume, onEnd } = {}) {
    const cfg = getNotifSound(), which = sound || cfg.sound, vol = volume ?? cfg.volume;
    const handle = { stopped: false, stop() {} };
    if (which === 'custom') {
      let blob = null;
      try { blob = await getBlob(NOTIF_BLOB_ID); } catch (e) { /* use Ping below */ }
      if (blob) {
        const url = URL.createObjectURL(blob), audio = new Audio(url);
        audio.volume = vol;
        let cap = 0;
        handle.stop = () => { if (handle.stopped) return; handle.stopped = true; clearTimeout(cap); audio.pause(); URL.revokeObjectURL(url); onEnd?.(); };
        audio.addEventListener('ended', () => handle.stop());
        cap = setTimeout(() => handle.stop(), NOTIF_PLAY_CAP_MS);
        audio.play().catch(() => { handle.stop(); });
        return handle;
      }
    }
    const ctx = getAudioCtx();
    if (!ctx) return handle;
    const out = ctx.createGain(); out.gain.value = vol; out.connect(ctx.destination);
    const seconds = (NOTIF_PATTERNS[which] || NOTIF_PATTERNS.ping)(ctx, out, ctx.currentTime + 0.02);
    const timer = setTimeout(() => handle.stop(), (seconds + 0.1) * 1000);
    handle.stop = () => { if (handle.stopped) return; handle.stopped = true; clearTimeout(timer); try { out.disconnect(); } catch (e) { /* gone */ } onEnd?.(); };
    return handle;
  }

  /** The one entry point other code uses. Respects the sound switch, the activity switch and a short cool-down. */
  function playNotifSound(source = 'exam') {
    if (!shouldPlayNotifSound(state.settings.notifSound, source, lastNotifSoundAt)) return null;
    lastNotifSoundAt = Date.now();
    return startNotifSound();
  }

  function updateNotifSound(patch) { state.settings.notifSound = { ...getNotifSound(), ...patch }; save(); render(); }

  /** Preview button: click once to hear a sound, click again to stop it. */
  async function togglePreviewN(which) {
    const wasThis = nPreviewWhich === which && nPreviewHandle && !nPreviewHandle.stopped;
    if (nPreviewHandle) nPreviewHandle.stop();
    if (previewHandle) previewHandle.stop();              // the alarm preview, so two never overlap
    nPreviewHandle = null; nPreviewWhich = '';
    $$('[data-nsnd-play],[data-snd-play]').forEach((b) => b.classList.remove('playing'));
    if (wasThis) return;
    const clear = () => { if (nPreviewWhich === which) { nPreviewWhich = ''; $$('[data-nsnd-play]').forEach((b) => b.classList.remove('playing')); } };
    nPreviewWhich = which;
    $$(`[data-nsnd-play="${which}"]`).forEach((b) => b.classList.add('playing'));
    nPreviewHandle = await startNotifSound({ sound: which, onEnd: clear });
  }

  /** Save a notification sound the student chose from their device. */
  async function importNotifSound(file) {
    const bad = validateNotifFile(file);
    if (bad) { toast(bad, 'error'); return; }
    const url = URL.createObjectURL(file);
    const seconds = await new Promise((resolve) => {
      const a = new Audio(), t = setTimeout(() => resolve(null), 6000);
      a.addEventListener('loadedmetadata', () => { clearTimeout(t); resolve(a.duration); });
      a.addEventListener('error', () => { clearTimeout(t); resolve(null); });
      a.src = url;
    });
    URL.revokeObjectURL(url);
    if (seconds === null || !Number.isFinite(seconds)) { toast('This audio file cannot be played. Try an MP3 or WAV file.', 'error'); return; }
    if (seconds > NOTIF_MAX_SECONDS) { toast(`Please choose a sound shorter than ${NOTIF_MAX_SECONDS} seconds.`, 'error'); return; }
    try { await putBlob(NOTIF_BLOB_ID, file); } catch (e) { toast('Could not save this file. Storage may be full.', 'error'); return; }   // IndexedDB -> included in backups
    state.settings.notifSound = { ...getNotifSound(), sound: 'custom', customName: file.name, customSize: file.size };
    save(); render();
    toast(`“${file.name}” is now your notification sound`);
  }
  async function removeNotifSound() {
    try { await deleteBlob(NOTIF_BLOB_ID); } catch (e) { /* ignore */ }
    const cur = getNotifSound();
    state.settings.notifSound = { ...cur, sound: cur.sound === 'custom' ? 'ping' : cur.sound, customName: '', customSize: 0 };
    save(); render(); toast('Custom notification sound removed');
  }

  // events for the Notification sound card (kept apart from the alarm sound handlers)
  $('#pageContent').addEventListener('click', (e) => {
    const c = (s) => e.target.closest(s); let el;
    if ((el = c('[data-nsnd-pick]'))) { updateNotifSound({ sound: el.dataset.nsndPick }); return; }
    if ((el = c('[data-nsnd-play]'))) { togglePreviewN(el.dataset.nsndPlay); return; }
    if (c('[data-nsnd-remove]')) { removeNotifSound(); return; }
  });
  $('#pageContent').addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-nsound-file]')) { const f = t.files[0]; t.value = ''; importNotifSound(f); }
    else if (t.matches('[data-nsnd-enabled]')) updateNotifSound({ enabled: t.checked });
    else if (t.matches('[data-nsnd-activity]')) updateNotifSound({ activity: t.checked });
    else if (t.matches('[data-nsnd-volume]')) { save(); if (nPreviewHandle) nPreviewHandle.stop(); nPreviewHandle = null; startNotifSound().then((h) => { nPreviewHandle = h; }); }   // hear the new level
  });
  $('#pageContent').addEventListener('input', (e) => {
    if (!e.target.matches('[data-nsnd-volume]')) return;
    const vol = Math.max(0.1, Math.min(1, Number(e.target.value) / 100));
    state.settings.notifSound = { ...getNotifSound(), volume: vol };
    e.target.parentElement.querySelector('.range-val').textContent = `${Math.round(vol * 100)}%`;
  });
  $('#pageContent').addEventListener('dragover', (e) => { const z = e.target.closest('[data-nsound-drop]'); if (z) { e.preventDefault(); z.classList.add('over'); } });
  $('#pageContent').addEventListener('dragleave', (e) => { e.target.closest('[data-nsound-drop]')?.classList.remove('over'); });
  $('#pageContent').addEventListener('drop', (e) => { const z = e.target.closest('[data-nsound-drop]'); if (z) { e.preventDefault(); z.classList.remove('over'); importNotifSound(e.dataTransfer.files[0]); } });

  /* =====================================================================
     2. ALERT ENGINE
     Every alarm / exam reminder goes through fireAlert(): it logs the alert,
     shows an in-app toast, a Windows (OS) notification and plays the sound.
     ===================================================================== */

  /** Keep a short history so the student can see what rang while they were away. */
  function logAlert({ title, body, kind, ref }) {
    state.alertLog = [{ id: uid(), at: Date.now(), title, body, kind: kind || 'info', ref }, ...(state.alertLog || [])].slice(0, 50);
  }

  /** Windows / macOS notification (only if the student allowed desktop notifications). */
  function osNotify(title, body, tag, sticky) {
    if (!getRem().desktop || !('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      // silent:true because we play our own sound; requireInteraction keeps alarms on screen until clicked.
      const n = new Notification(title, { body, tag, silent: true, requireInteraction: !!sticky, icon: document.querySelector('link[rel=icon]')?.href });
      n.onclick = () => { window.focus(); n.close(); };
    } catch (e) { /* notifications unavailable */ }
  }

  /* =====================================================================
     APP ACTIVITY NOTIFICATIONS
     One helper, notifyActivity(), announces important creates / edits / deletes.
     - per-section on/off switches  (state.settings.activity.sections)
     - separate in-app and Windows desktop switches
     - NEVER called from save(), autosave, timers or sliders (that would be noise)
     - the same event is only announced once inside a few seconds (de-dupe)
     ===================================================================== */
  const getActivityCfg = () => normalizeActivityCfg(state.settings.activity);
  const actDedupe = createDeduper();
  const actClip = (s, n = 60) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const ACT_LABEL = { module: 'Module', assignment: 'Assignment', note: 'Note', exam: 'Exam', event: 'Timetable item', countdown: 'Countdown', study: 'Study session', file: 'Resource', resourceLink: 'Resource', lesson: 'Lesson', studyTask: 'Study task' };
  const ACT_SECTION = { assignment: 'assignments', note: 'notes', exam: 'exams', study: 'planner', lesson: 'planner', studyTask: 'planner', file: 'files', resourceLink: 'files', module: 'general', event: 'general', countdown: 'general' };

  function activityOsNotify(title, body, tag) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const n = new Notification(`UniDesk · ${title}`, { body: body || '', tag: `act|${tag}`, silent: true, icon: document.querySelector('link[rel=icon]')?.href });
      n.onclick = () => { window.focus(); n.close(); };
      setTimeout(() => { try { n.close(); } catch (e) { /* already closed */ } }, 8000);
    } catch (e) { /* notifications unavailable */ }
  }

  /**
   * @param {string} section  one of ACTIVITY_SECTIONS keys
   * @param {string} title    short headline, e.g. "Assignment created"
   * @param {string} [body]   what it was about (item title)
   * @param {{key?:string,force?:boolean,test?:boolean}} [opts]  key = de-dupe key; test = ignore the section switch
   * @returns {boolean} true if something was shown
   */
  function notifyActivity(section, title, body = '', opts = {}) {
    const key = opts.key || `${section}|${title}|${body}`;
    if (!opts.force && !actDedupe.allow(key)) return false;
    if (!opts.test) logHistory(section, title, body);     // History is kept even when pop-ups are switched off
    const cfg = getActivityCfg();
    const ch = opts.test ? { inApp: cfg.inApp, desktop: cfg.desktop } : activityChannels(state.settings.activity, section);
    if (!ch.inApp && !ch.desktop) return false;
    if (ch.inApp) toast(body ? `${title} · ${body}` : title);
    if (ch.desktop) activityOsNotify(title, body, key);
    playNotifSound('activity');                            // only if 'also for app activity' is switched on
    return true;
  }

  function updateActivity(patch) { state.settings.activity = { ...getActivityCfg(), ...patch }; save(); render(); }

  /* =====================================================================
     HISTORY PAGE
     A log of meaningful actions, fed only by notifyActivity() - so autosaves,
     timers and sliders never appear. Stores the action, the item's title,
     the section and the time (never notes, file contents or tokens).
     state.history is newest first and capped (see history-rules.js).
     ===================================================================== */
  let histQuery = '', histSection = 'all', histSaveTimer = 0;

  function logHistory(section, action, item) {
    const entry = makeEntry({ section, action, item });
    if (!entry) return;
    state.history = addEntry(Array.isArray(state.history) ? state.history : [], entry);
    clearTimeout(histSaveTimer);
    histSaveTimer = setTimeout(save, 800);               // one quiet save, not one per click
    if (page === 'history') histRefresh();
  }

  const histTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  function histView() {
    const all = normalizeHistory(state.history);
    return { all, matches: filterHistory(all, { query: histQuery, section: histSection }) };
  }

  function histListHtml(view = histView()) {
    const { all, matches } = view;
    if (!all.length) return `<div class="hist-empty"><strong>Nothing here yet</strong><p>When you add, edit, delete, export or restore something, it will be listed here.</p></div>`;
    if (!matches.length) return `<div class="hist-empty"><strong>No matches</strong><p>Try a different word or choose “All sections”.</p></div>`;
    const shown = matches.slice(0, HISTORY_RENDER_MAX);
    const rows = groupByDay(shown).map((g) => `<div class="hist-day">${esc(g.label)}</div>${g.items.map((e) => `<div class="hist-row"><span class="hist-chip" data-sec="${esc(e.section)}">${esc(sectionLabel(e.section))}</span><div class="hist-main"><strong>${esc(e.action)}</strong>${e.item ? `<small>${esc(e.item)}</small>` : ''}</div><time datetime="${new Date(e.at).toISOString()}">${esc(histTime(e.at))}</time><button class="icon-btn hist-del" data-hist-del="${esc(e.id)}" title="Delete this entry" aria-label="Delete this history entry">×</button></div>`).join('')}`).join('');
    return rows + (matches.length > shown.length ? `<p class="p-hint hist-more">Showing the newest ${shown.length} of ${matches.length}. Search or filter to narrow it down.</p>` : '');
  }

  // Only the list is redrawn, so the search box keeps its cursor.
  function histRefresh() {
    const box = $('#histList'); if (!box) return;
    const view = histView();
    box.innerHTML = histListHtml(view);
    const count = $('#histCount'); if (count) count.textContent = view.all.length ? `${view.matches.length} of ${view.all.length}` : '';
    const clear = $('[data-hist-clear]'); if (clear) clear.disabled = !view.all.length;
  }

  function renderHistory() {
    const view = histView();
    const actions = `<button class="button button-secondary" data-hist-clear ${view.all.length ? '' : 'disabled'}>Clear all</button>`;
    return `${renderHeading('YOUR ACTIVITY LOG', 'History', 'What you added, changed, removed, exported or restored. Autosaves, timers and file contents are never recorded.', actions)}
      <section class="panel hist-panel"><div class="hist-toolbar"><input class="filter-input hist-search" type="search" data-hist-search placeholder="Search actions or items…" value="${esc(histQuery)}" aria-label="Search history"><select class="select-small hist-select" data-hist-section aria-label="Filter by section"><option value="all">All sections</option>${ACTIVITY_SECTIONS.map((s) => `<option value="${s.key}" ${histSection === s.key ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select><span class="hist-count" id="histCount">${view.all.length ? `${view.matches.length} of ${view.all.length}` : ''}</span></div>
      <div class="hist-list" id="histList">${histListHtml(view)}</div></section>`;
  }

  $('#pageContent').addEventListener('input', (e) => {
    if (!e.target.matches('[data-hist-search]')) return;
    histQuery = e.target.value; histRefresh();
  });
  $('#pageContent').addEventListener('change', (e) => {
    if (!e.target.matches('[data-hist-section]')) return;
    histSection = e.target.value; histRefresh();
  });
  $('#pageContent').addEventListener('click', (e) => {
    const del = e.target.closest('[data-hist-del]');
    if (del) { state.history = removeEntry(normalizeHistory(state.history), del.dataset.histDel); save(); histRefresh(); toast('History entry deleted'); return; }
    if (e.target.closest('[data-hist-clear]')) {
      showModal(`<div class="modal"><div class="modal-head"><h2>Clear all history?</h2><button class="icon-btn" data-close-modal>×</button></div><div class="modal-body"><p style="color:var(--bright)">This removes every entry from the History list. Your assignments, notes and other data are not touched.</p></div><div class="modal-foot"><button class="button button-quiet" data-close-modal>Cancel</button><button class="button button-danger" id="histClearYes">Clear history</button></div></div>`);
      $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
      $('#histClearYes').onclick = () => { state.history = []; clearTimeout(histSaveTimer); save(); closeModal(); render(); toast('History cleared'); };
    }
  });

  /* =====================================================================
     MEDIA LIBRARY
     Local videos / pictures and supported online links, shared across the app
     or linked to one module. state.media holds only small details (title,
     caption, tags, size...). The files and their thumbnails live in IndexedDB
     (ids "<id>" and "<id>-thumb"), exactly like other uploads, so large
     media never enters the saved JSON. Rules: media-rules.js.
     ===================================================================== */
  let mediaFilter = { query: '', type: 'all', source: 'all', moduleId: 'all', tag: '' };
  let mediaUrls = [], mediaThumbRun = 0, mediaBusy = false;
  const mediaList = () => (Array.isArray(state.media) ? state.media : (state.media = []));
  const mediaModuleLabel = (m) => (m.moduleId && moduleById(m.moduleId) ? moduleName(m.moduleId) : 'Common library');
  const mediaFiltered = () => filterMedia(mediaList(), isScope(mediaFilter.moduleId) ? { ...mediaFilter, moduleId: 'all' } : mediaFilter, (id) => moduleById(id)?.name || '')
    .filter((m) => !isScope(mediaFilter.moduleId) || inScope(mediaFilter.moduleId, m.moduleId, state.modules));
  const mediaModuleOptions = (selected) => moduleOptions(state.modules.filter((m) => !m.archived || m.id === selected), selected, { first: [['', 'Common library (no module)']], label: (m) => m.name + (m.archived ? ' (archived)' : '') });
  const mediaStamp = () => { undoGestureAt = Date.now(); };   // a long upload is still one user action for Undo

  function mediaCardHtml(m) {
    const local = m.source === 'local';
    const online = !local && m.thumbUrl ? `<img data-media-img src="${esc(m.thumbUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
    const dur = m.duration ? `<span class="media-badge dur">${esc(formatDuration(m.duration))}</span>` : '';
    const kind = m.type === 'video' ? '<span class="media-badge play" aria-hidden="true">▶</span>' : '';
    const glyph = m.type === 'video' ? '▶' : m.type === 'audio' ? '♪' : '▣';
    const info = local ? `${formatSize(m.size)}${m.width ? ` · ${m.width}×${m.height}` : ''}` : (PROVIDER_LABEL[m.provider] || 'Online');
    return `<article class="media-card" data-media-card="${esc(m.id)}"><button class="media-thumb" data-kind="${esc(m.type)}" data-media-open="${esc(m.id)}" data-media-thumb="${esc(m.id)}" title="${m.provider === 'youtube' || m.provider === 'vimeo' ? 'Open in your browser' : 'Open'}" aria-label="Open ${esc(m.title)}"><span class="media-ph" aria-hidden="true">${glyph}</span>${online}${kind}${dur}<span class="media-badge src">${local ? 'On this PC' : 'Online'}</span></button>
      <div class="media-body"><strong title="${esc(m.title)}">${esc(m.title)}</strong>${m.caption ? `<p>${esc(m.caption)}</p>` : ''}<div class="media-meta">${esc(mediaModuleLabel(m))} · ${esc(info)}</div>${(m.tags || []).length ? `<div class="media-tags">${m.tags.map((t) => `<button class="media-tag" data-media-tag="${esc(t)}">#${esc(t)}</button>`).join('')}</div>` : ''}</div>
      <div class="media-actions"><button class="button button-secondary" data-media-open="${esc(m.id)}">Open</button><button class="button button-quiet" data-media-edit="${esc(m.id)}">Edit</button><button class="button button-quiet" data-media-del="${esc(m.id)}">Delete</button></div></article>`;
  }

  function mediaGridHtml() {
    const all = mediaList(), list = mediaFiltered();
    if (!all.length) return emptyState('Your media library is empty', 'Add lecture videos, recordings, diagrams and photos from this computer, or paste a YouTube, Vimeo or direct picture / video / audio link.', `<button class="button button-primary" data-media-add>＋ Add media</button> <button class="button button-secondary" data-media-link>🔗 Add a link</button>`);
    if (!list.length) return `<div class="media-empty"><strong>No matches</strong><p>Try other words or clear the filters.</p><button class="button button-secondary" data-media-reset>Clear filters</button></div>`;
    return `<div class="media-grid">${list.map(mediaCardHtml).join('')}</div>`;
  }

  function mediaTagsHtml() {
    const tags = tagCounts(mediaList()).slice(0, 14);
    if (!tags.length) return '';
    return tags.map((t) => `<button class="filter-chip ${mediaFilter.tag.toLowerCase() === t.tag.toLowerCase() ? 'active' : ''}" data-media-tag="${esc(t.tag)}">#${esc(t.tag)} <small>${t.count}</small></button>`).join('');
  }

  function mediaCountText() {
    const all = mediaList(), list = mediaFiltered(), bytes = totalLocalBytes(all);
    return `${list.length === all.length ? `${all.length} item${all.length === 1 ? '' : 's'}` : `${list.length} of ${all.length} items`}${bytes ? ` · ${formatSize(bytes)} stored on this computer` : ''}`;
  }

  function renderMedia() {
    const f = mediaFilter, chip = (key, value, label) => `<button class="filter-chip ${f[key] === value ? 'active' : ''}" data-media-filter="${key}:${value}">${label}</button>`;
    return `${renderHeading('SHARED LIBRARY', 'Media Library', 'Videos, pictures, audio and online links in one place. Keep them common to everything or link them to a module.', `<button class="button button-secondary" data-media-link>🔗 Add a link</button><button class="button button-primary" data-media-add>＋ Add media</button>`)}
      <div class="filter-row"><input id="mediaSearch" class="filter-input" type="search" placeholder="⌕  Search title, caption, tags…" value="${esc(f.query)}" aria-label="Search media">
        <select class="select-small" data-media-select="moduleId" aria-label="Filter by year, semester or module">${moduleOptions(state.modules.filter((m) => !m.archived || f.moduleId === m.id), f.moduleId, { first: [['all', 'All modules'], ['common', 'Common library']], scopes: true })}</select>
        <select class="select-small" data-media-select="source" aria-label="Filter by source"><option value="all">All sources</option><option value="local" ${f.source === 'local' ? 'selected' : ''}>On this PC</option><option value="online" ${f.source === 'online' ? 'selected' : ''}>Online links</option></select>
        ${chip('type', 'all', 'All')}${chip('type', 'image', 'Pictures')}${chip('type', 'video', 'Videos')}${chip('type', 'audio', 'Audio')}</div>
      <div class="filter-row media-tagrow" id="mediaTags">${mediaTagsHtml()}</div>
      <div class="panel"><div class="panel-head"><div><div class="panel-title">Library</div><div class="panel-subtitle" id="mediaCount">${esc(mediaCountText())}</div></div></div><div id="mediaGrid">${mediaGridHtml()}</div></div>`;
  }

  // Only the grid is redrawn while typing, so the search box keeps its cursor.
  function mediaRefresh() {
    const grid = $('#mediaGrid'); if (!grid) return;
    grid.innerHTML = mediaGridHtml();
    const tags = $('#mediaTags'); if (tags) tags.innerHTML = mediaTagsHtml();
    const count = $('#mediaCount'); if (count) count.textContent = mediaCountText();
    mediaLoadThumbs();
  }

  // Local thumbnails are tiny stored images; show them without touching the big files.
  async function mediaLoadThumbs() {
    const run = ++mediaThumbRun;
    mediaUrls.forEach((u) => URL.revokeObjectURL(u)); mediaUrls = [];
    for (const node of $$('[data-media-thumb]')) {
      const m = mediaList().find((x) => x.id === node.dataset.mediaThumb);
      if (!m || m.source !== 'local' || !m.hasThumb) continue;
      try {
        const blob = await getBlob(thumbBlobId(m.id));
        if (run !== mediaThumbRun || !node.isConnected || !blob) continue;
        const url = URL.createObjectURL(blob); mediaUrls.push(url);
        const img = document.createElement('img'); img.dataset.mediaImg = ''; img.alt = ''; img.src = url;
        node.prepend(img);
      } catch (e) { /* no thumbnail: the placeholder stays */ }
    }
  }

  const mediaWait = (target, ok, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('timeout')); }, ms);
    const done = () => { cleanup(); resolve(); }, fail = () => { cleanup(); reject(new Error('error')); };
    const cleanup = () => { clearTimeout(timer); target.removeEventListener(ok, done); target.removeEventListener('error', fail); };
    target.addEventListener(ok, done, { once: true }); target.addEventListener('error', fail, { once: true });
  });

  function mediaDraw(source, width, height) {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    canvas.getContext('2d').drawImage(source, 0, 0, width, height);
    return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/webp', THUMB_QUALITY));
  }

  /** Makes a small thumbnail in the browser. Never throws: a failure just means "no thumbnail". */
  async function mediaMakeThumb(file, type) {
    const url = URL.createObjectURL(file);
    try {
      if (type === 'image') {
        const img = new Image(); img.src = url; await mediaWait(img, 'load', 15000);
        const size = fitSize(img.naturalWidth, img.naturalHeight, THUMB_MAX);
        return { blob: await mediaDraw(img, size.width, size.height), width: img.naturalWidth, height: img.naturalHeight };
      }
      if (type === 'audio') {
        const audio = new Audio(); audio.preload = 'metadata'; audio.src = url;
        await mediaWait(audio, 'loadedmetadata', VIDEO_THUMB_TIMEOUT_MS);
        const length = Number.isFinite(audio.duration) ? audio.duration : 0;
        audio.removeAttribute('src'); audio.load();
        return { blob: null, duration: length };
      }
      const video = document.createElement('video'); video.muted = true; video.preload = 'auto'; video.playsInline = true; video.src = url;
      await mediaWait(video, 'loadeddata', VIDEO_THUMB_TIMEOUT_MS);
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const info = { duration, width: video.videoWidth, height: video.videoHeight, blob: null };
      try {
        const seeked = mediaWait(video, 'seeked', VIDEO_THUMB_TIMEOUT_MS);
        video.currentTime = duration > 2 ? Math.min(duration * 0.1, 10) : 0.1;
        await seeked;
        const size = fitSize(video.videoWidth, video.videoHeight, THUMB_MAX);
        info.blob = await mediaDraw(video, size.width, size.height);
      } catch (e) { /* codec or seek problem: keep the details, skip the picture */ }
      video.removeAttribute('src'); video.load();
      return info;
    } catch (e) { return { blob: null }; } finally { URL.revokeObjectURL(url); }
  }

  function mediaAddModal() {
    const preset = mediaFilter.moduleId !== 'all' && mediaFilter.moduleId !== 'common' ? mediaFilter.moduleId : '';
    showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>Add media</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><form id="mediaAddForm"><div class="modal-body"><div class="form-grid">
      <div class="form-field full"><label>Videos, pictures or audio *</label><input type="file" name="files" multiple accept="image/*,video/*,audio/*" required><small class="p-hint">Any size. Files stay on this computer, not in your saved data. Files over ${esc(formatSize(BACKUP_MEDIA_MAX))} are left out of backups.</small></div>
      <div class="form-field"><label>Module</label><select name="moduleId">${mediaModuleOptions(preset)}</select></div>
      <div class="form-field"><label>Tags</label><input name="tags" placeholder="lecture, exam prep" maxlength="200"></div>
      <div class="form-field full"><label>Title <small>(one file only; otherwise the file name is used)</small></label><input name="title" maxlength="120"></div>
      <div class="form-field full"><label>Caption</label><textarea name="caption" rows="2" maxlength="600"></textarea></div>
      <div class="form-field full media-progress" id="mediaProgress" hidden></div></div></div>
      <div class="modal-foot"><button type="button" class="button button-quiet" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Add to library</button></div></form></div>`);
    $$('[data-close-modal]').forEach((b) => (b.onclick = () => { if (!mediaBusy) closeModal(); }));
    $('#mediaAddForm').onsubmit = async (e) => {
      e.preventDefault();
      if (mediaBusy) return;
      const form = new FormData(e.target), files = [...e.target.elements.files.files];
      mediaBusy = true; const submit = e.target.querySelector('[type=submit]'); submit.disabled = true;
      const note = $('#mediaProgress'); note.hidden = false;
      const result = await mediaAddFiles(files, { moduleId: form.get('moduleId'), tags: form.get('tags'), title: files.length === 1 ? form.get('title') : '', caption: form.get('caption') }, (i) => { note.textContent = `Adding ${i} of ${files.length}…`; submit.textContent = 'Working…'; });
      mediaBusy = false;
      closeModal(); render();
      if (result.added) toast(`Added ${result.added} item${result.added === 1 ? '' : 's'} to the Media Library`);
      if (result.errors.length) toast(result.errors.slice(0, 2).join(' '), 'error');
    };
  }

  async function mediaAddFiles(files, fields, progress) {
    const errors = [], items = [];
    for (const [index, file] of files.entries()) {
      progress?.(index + 1);
      const check = classifyFile(file);
      if (!check.ok) { errors.push(check.error); continue; }
      const id = uid(); let stored = false;
      try {
        await putBlob(id, file); stored = true;
        const thumb = await mediaMakeThumb(file, check.type);
        let hasThumb = false;
        if (thumb.blob) { try { await putBlob(thumbBlobId(id), thumb.blob); hasThumb = true; } catch (e) { /* thumbnail is optional */ } }
        items.push(makeLocalItem({ id, file, type: check.type, ...fields, hasThumb, duration: thumb.duration, width: thumb.width, height: thumb.height }));
      } catch (e) {
        if (stored) { try { await deleteBlob(id); } catch (x) { /* ignore */ } }
        errors.push(`${file.name} could not be stored (is the disk full?).`);
      }
    }
    if (items.length) {
      mediaStamp();
      mediaList().unshift(...items.reverse());
      save();
      notifyActivity('media', items.length === 1 ? `${items[0].type === 'video' ? 'Video' : items[0].type === 'audio' ? 'Audio' : 'Picture'} added` : `${items.length} media items added`, items.length === 1 ? items[0].title : '', { key: `media-add:${items[0].id}` });
    }
    return { added: items.length, errors };
  }

  function mediaLinkModal() {
    const preset = mediaFilter.moduleId !== 'all' && mediaFilter.moduleId !== 'common' ? mediaFilter.moduleId : '';
    showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>Add an online link</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><form id="mediaLinkForm"><div class="modal-body"><div class="form-grid">
      <div class="form-field full"><label>Link *</label><input name="url" placeholder="https://www.youtube.com/watch?v=…" required maxlength="500" autocomplete="off"><small class="p-hint">${esc(SUPPORTED_LINKS_HINT)} YouTube and Vimeo open in your browser.</small><small class="media-error" id="mediaLinkError" role="alert"></small></div>
      <div class="form-field"><label>Module</label><select name="moduleId">${mediaModuleOptions(preset)}</select></div>
      <div class="form-field"><label>Tags</label><input name="tags" placeholder="lecture, exam prep" maxlength="200"></div>
      <div class="form-field full"><label>Title</label><input name="title" maxlength="120" placeholder="Optional"></div>
      <div class="form-field full"><label>Caption</label><textarea name="caption" rows="2" maxlength="600"></textarea></div></div></div>
      <div class="modal-foot"><button type="button" class="button button-quiet" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Add link</button></div></form></div>`);
    $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
    $('#mediaLinkForm').onsubmit = (e) => {
      e.preventDefault();
      const form = new FormData(e.target), parsed = parseOnlineUrl(form.get('url')), error = $('#mediaLinkError');
      if (!parsed.ok) { error.textContent = parsed.error; return; }
      if (mediaList().some((m) => m.source === 'online' && m.url === parsed.url)) { error.textContent = 'That link is already in your library.'; return; }
      const item = makeOnlineItem({ id: uid(), parsed, title: form.get('title'), caption: form.get('caption'), tags: form.get('tags'), moduleId: form.get('moduleId') });
      mediaStamp(); mediaList().unshift(item); save();
      notifyActivity('media', 'Online link added', item.title, { key: `media-add:${item.id}` });
      closeModal(); render(); toast('Link added to the Media Library');
    };
  }

  function mediaEditModal(id) {
    const m = mediaList().find((x) => x.id === id); if (!m) return;
    showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>Edit media</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><form id="mediaEditForm"><div class="modal-body"><div class="form-grid">
      <div class="form-field full"><label>Title *</label><input name="title" value="${esc(m.title)}" required maxlength="120"></div>
      <div class="form-field full"><label>Caption</label><textarea name="caption" rows="3" maxlength="600">${esc(m.caption || '')}</textarea></div>
      <div class="form-field"><label>Module</label><select name="moduleId">${mediaModuleOptions(m.moduleId)}</select></div>
      <div class="form-field"><label>Tags</label><input name="tags" value="${esc((m.tags || []).join(', '))}" maxlength="200" placeholder="up to ${MAX_TAGS} tags, comma separated"></div>
      <div class="form-field full"><small class="p-hint">${m.source === 'local' ? `${esc(m.fileName)} · ${esc(formatSize(m.size))} · stored on this computer` : esc(m.url)}</small></div></div></div>
      <div class="modal-foot"><button type="button" class="button button-quiet" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Save changes</button></div></form></div>`);
    $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
    $('#mediaEditForm').onsubmit = (e) => {
      e.preventDefault();
      const form = new FormData(e.target);
      Object.assign(m, cleanFields({ title: form.get('title'), caption: form.get('caption'), tags: form.get('tags'), moduleId: form.get('moduleId') }, m.title), { updatedAt: Date.now() });
      mediaStamp(); save();
      notifyActivity('media', 'Media edited', m.title, { key: `media-edit:${m.id}` });
      closeModal(); render(); toast('Changes saved');
    };
  }

  function mediaDeleteModal(id) {
    const m = mediaList().find((x) => x.id === id); if (!m) return;
    showModal(`<div class="modal" role="alertdialog" aria-modal="true"><div class="modal-head"><h2>Delete this item?</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><div class="modal-body"><p style="color:var(--bright)"><strong>${esc(m.title)}</strong> will be removed from the Media Library${m.source === 'local' ? ' and its file from this computer' : ''}. You can bring it back with Ctrl+Z.</p></div><div class="modal-foot"><button class="button button-quiet" data-close-modal>Cancel</button><button class="button button-danger" id="mediaDelYes">Delete</button></div></div>`);
    $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
    $('#mediaDelYes').onclick = async () => {
      // Stored files go first: Undo keeps them safe (see undoHoldBlob) until nothing can bring the item back.
      for (const blobId of mediaBlobIds(m)) { try { await deleteBlob(blobId); } catch (e) { console.warn(e); } }
      mediaStamp(); state.media = mediaList().filter((x) => x.id !== m.id); save();
      notifyActivity('media', 'Media deleted', m.title, { key: `media-del:${m.id}` });
      closeModal(); render(); toast('Deleted. Press Ctrl+Z to undo.');
    };
  }

  /** A playable address for one item, or null when the file is gone. */
  async function mediaSource(m) {
    if (m.source === 'online') return { url: m.url, online: true };
    const stored = m.source === 'file' ? m.file : await getBlob(m.id);
    if (!stored) return null;
    const blob = stored.type ? stored : new Blob([stored], { type: m.mime });
    return { url: URL.createObjectURL(blob), blob, revoke: true };
  }
  async function mediaOpen(id) {
    const m = mediaList().find((x) => x.id === id); if (!m) return;
    if (m.provider === 'youtube' || m.provider === 'vimeo') { window.open(m.url, '_blank', 'noopener,noreferrer'); toast('Opening in your browser'); return; }
    if (m.type === 'video' || m.type === 'audio') {
      const playable = (x) => (x.type === 'video' || x.type === 'audio') && x.provider !== 'youtube' && x.provider !== 'vimeo';
      // The playlist is what the Media Library is showing; the chosen item is always in it.
      let items = mediaFiltered().filter(playable);
      if (!items.some((x) => x.id === m.id)) items = [m, ...items];
      openPlayer({ items, id: m.id, loadSource: mediaSource, desktop: window.parent.unideskPlayer || window.unideskPlayer || null });
      return;
    }
    let src = m.url, revoke = null;
    if (m.source === 'local') {
      try {
        const source = await mediaSource(m);
        if (!source) { toast(m.outsideBackup ? 'This large file was not included in the backup. Add it again from your PC.' : 'This file is not available on this computer any more.', 'error'); return; }
        src = revoke = source.url;
      } catch (e) { toast('Could not open this file.', 'error'); return; }
    }
    const view = `<img src="${esc(src)}" alt="${esc(m.title)}" referrerpolicy="no-referrer" style="max-width:100%;max-height:62vh;border-radius:8px">`;
    showModal(`<div class="modal wide" role="dialog" aria-modal="true"><div class="modal-head"><h2>${esc(m.title)}</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><div class="modal-body" style="text-align:center">${view}${m.caption ? `<p style="margin:12px 0 0;color:var(--bright)">${esc(m.caption)}</p>` : ''}${(m.tags || []).length ? `<div class="media-tags" style="justify-content:center;margin-top:8px">${m.tags.map((t) => `<span class="media-tag">#${esc(t)}</span>`).join('')}</div>` : ''}</div><div class="modal-foot">${m.source === 'online' ? '' : '<button class="button button-primary" data-open-viewer>Open in image viewer</button>'}<button class="button button-quiet" data-close-modal>Close</button></div></div>`);
    $$('[data-open-viewer]').forEach((b) => (b.onclick = async () => {
      const list = mediaFiltered().filter((x) => x.type === 'image' && x.source !== 'online');
      if (!list.some((x) => x.id === m.id)) list.unshift(m);
      closeModal(); if (revoke) URL.revokeObjectURL(revoke);
      const { openImages } = await import('./viewer/image.js');
      openImages(list.map((x) => ({ name: x.name || x.title, load: async () => (await mediaSource(x).then((r) => { if (r?.revoke) URL.revokeObjectURL(r.url); return r?.blob; })) })), list.findIndex((x) => x.id === m.id));
    }));
    $$('[data-close-modal]').forEach((b) => (b.onclick = () => { closeModal(); if (revoke) URL.revokeObjectURL(revoke); }));
  }

  document.addEventListener('error', (e) => { if (e.target?.matches?.('img[data-media-img]')) e.target.remove(); }, true);   // broken online thumbnail: keep the placeholder
  $('#pageContent').addEventListener('input', (e) => {
    if (!e.target.matches('#mediaSearch')) return;
    mediaFilter.query = e.target.value; mediaRefresh();
  });
  $('#pageContent').addEventListener('change', (e) => {
    const sel = e.target.closest?.('[data-media-select]'); if (!sel) return;
    mediaFilter[sel.dataset.mediaSelect] = sel.value; render();
  });
  $('#pageContent').addEventListener('click', (e) => {
    const hit = (attr) => e.target.closest(`[${attr}]`);
    let el;
    if (hit('data-media-add')) mediaAddModal();
    else if (hit('data-media-link')) mediaLinkModal();
    else if ((el = hit('data-media-open'))) mediaOpen(el.dataset.mediaOpen);
    else if ((el = hit('data-media-edit'))) mediaEditModal(el.dataset.mediaEdit);
    else if ((el = hit('data-media-del'))) mediaDeleteModal(el.dataset.mediaDel);
    else if ((el = hit('data-media-tag'))) { const tag = el.dataset.mediaTag; mediaFilter.tag = mediaFilter.tag.toLowerCase() === tag.toLowerCase() ? '' : tag; render(); }
    else if ((el = hit('data-media-filter'))) { const [key, value] = el.dataset.mediaFilter.split(':'); mediaFilter[key] = value; render(); }
    else if (hit('data-media-reset')) { mediaFilter = { query: '', type: 'all', source: 'all', moduleId: 'all', tag: '' }; render(); }
  });

  /* =====================================================================
     UNDO / REDO   (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z)
     After every save() the changed items (added / edited / deleted) are
     compared with the last snapshot and kept as one small step - see
     undo-rules.js for what is covered. Rules:
     - only saves that follow a click / key / form submit count (timers and
       background jobs never create steps)
     - restoring a backup, or any huge change, clears the stacks
     - steps live in memory only, so a restart starts fresh
     - never fires inside inputs, text areas, editable text or open forms
     - attachments / uploads of deleted items are kept until no step needs them
     ===================================================================== */
  var undoMgr = null, undoSnap = null, undoStateRef = null, undoApplying = false, undoGestureAt = 0, undoBlobIds = new Set(), undoHeld = new Set();
  const UNDO_HELD_KEY = 'unidesk-undo-held';

  function undoPersistHeld() {
    try { if (undoHeld.size) localStorage.setItem(UNDO_HELD_KEY, JSON.stringify([...undoHeld])); else localStorage.removeItem(UNDO_HELD_KEY); } catch (e) { /* storage unavailable */ }
  }
  /** Called instead of really deleting a stored file that a saved item still points at. */
  function undoHoldBlob(id) {
    if (!undoMgr || !undoBlobIds.has(String(id))) return false;
    undoHeld.add(String(id)); undoPersistHeld();
    return true;
  }
  /** Really deletes held files once neither the data nor any step needs them. */
  async function undoPurgeHeld() {
    if (!undoMgr || !undoHeld.size) return;
    const needed = new Set([...undoBlobIds, ...undoMgr.blobIds()]);
    for (const id of [...undoHeld]) {
      if (needed.has(id)) continue;
      undoHeld.delete(id);
      try { await (cloudUser ? cloudRequest('delete', id) : localDelete(id)); } catch (e) { console.warn(e); }
    }
    undoPersistHeld();
  }

  function undoCapture() {
    if (!undoMgr || undoApplying) return;
    if (undoStateRef !== state) {                         // a restore or cloud load replaced the data
      undoStateRef = state; undoMgr.clear();
      undoSnap = snapshotOf(state); undoBlobIds = undoSnap.blobs; undoPurgeHeld();
      return;
    }
    const next = snapshotOf(state);
    const changes = diffSnapshots(undoSnap, next);
    undoSnap = next; undoBlobIds = next.blobs;
    if (!changes.length) return;
    if (Date.now() - undoGestureAt > UNDO_GESTURE_MS) return;          // not caused by the user
    if (changes.length > UNDO_BULK_LIMIT) undoMgr.clear();             // import-sized change: not a normal step
    else undoMgr.record({ label: labelFor(changes), changes, at: Date.now() });
    undoPurgeHeld();
  }

  function undoStep(direction) {
    if (!undoMgr) return false;
    const entry = direction === 'undo' ? undoMgr.undo() : undoMgr.redo();
    if (!entry) { toast(direction === 'undo' ? 'Nothing to undo' : 'Nothing to redo'); return false; }
    undoApplying = true;
    try {
      applyChanges(state, entry.changes, direction);
      undoSnap = snapshotOf(state); undoBlobIds = undoSnap.blobs;
      for (const id of undoMgr.blobIds()) if (!undoBlobIds.has(id)) undoHeld.add(id);   // keep files of items that are gone for now
      undoPersistHeld();
      save(); render();
    } finally { undoApplying = false; }
    toast(`${direction === 'undo' ? 'Undid' : 'Redid'}: ${entry.label}`);
    return true;
  }

  function undoKey(e) {
    const action = shortcutAction(e);
    if (!action || e.defaultPrevented || e.repeat || e.isComposing) return;
    if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;   // typing keeps its own undo
    if ($('#modalRoot')?.firstElementChild) return;                                          // a form is open
    e.preventDefault();
    undoStep(action);
  }

  function undoInit() {
    undoMgr = createUndoManager(); undoStateRef = state;
    undoSnap = snapshotOf(state); undoBlobIds = undoSnap.blobs;
    try { const held = JSON.parse(localStorage.getItem(UNDO_HELD_KEY) || '[]'); if (Array.isArray(held)) held.forEach((id) => undoHeld.add(String(id))); } catch (e) { /* ignore */ }
    undoPurgeHeld();                                     // after a restart nothing can be undone, so leftovers can go
    for (const type of ['pointerdown', 'click', 'keydown', 'change', 'submit']) document.addEventListener(type, () => { undoGestureAt = Date.now(); }, true);
    document.addEventListener('keydown', undoKey);
  }
  async function requestActivityDesktop() {
    if (!('Notification' in window)) { toast('Desktop notifications are not supported here.', 'error'); return false; }
    let p = Notification.permission; if (p === 'default') p = await Notification.requestPermission();
    if (p !== 'granted') { toast('Windows notifications are blocked — allow them for UniDesk in Windows settings.', 'error'); return false; }
    return true;
  }

  /**
   * Show one alert everywhere.
   * kind: 'alarm' (rings until dismissed) | 'exam' (one short sound) | 'info'
   */
  async function fireAlert({ key, title, body, kind = 'info', ref }) {
    logAlert({ title, body, kind, ref });
    save();
    toast(`🔔 ${title}`);
    osNotify(title, body + noteSuffix(ref), key || title, kind === 'alarm');
    if (kind === 'exam' && getExamRem().sound) playNotifSound(kind === 'exam' && key === 'test-notif' ? 'test' : 'exam');   // alarms keep their own sound (ringAlarm)
    updateBell();
    if (page === 'reminders' || page === 'exams') render();           // refresh "next up" texts
  }

  /* ---------- the big "alarm is ringing" window ---------- */
  function ringAlarm(alarm) {
    $$(`.alarm-ring[data-alarm="${alarm.id}"]`).forEach((n) => n._stop?.());
    const el = document.createElement('div');
    el.className = 'alarm-ring'; el.dataset.alarm = alarm.id;
    el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-label', `Alarm: ${alarm.title}`);
    el.innerHTML = `<div class="alarm-card"><div class="alarm-bell">${svgi('bell', 34)}</div><small>${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</small><h2>${esc(alarm.title)}</h2>${alarm.note ? `<p>${esc(alarm.note)}</p>` : ''}<div class="alarm-actions"><button class="button button-secondary" data-ring-snooze="5">Snooze 5 min</button><button class="button button-secondary" data-ring-snooze="10">Snooze 10 min</button><button class="button button-primary" data-ring-dismiss>Dismiss</button></div></div>`;
    document.body.append(el);
    const sound = startAlarmSound(alarm);
    el._stop = () => { sound.stop(); el.remove(); };
    fireAlert({ key: `ring:${alarm.id}:${Date.now()}`, title: alarm.title, body: 'Your reminder is ringing', kind: 'alarm', ref: (state.alarms || []).some((a) => a.id === alarm.id) ? `al:${alarm.id}` : undefined });
  }
  document.addEventListener('click', (e) => {
    const ring = e.target.closest('.alarm-ring'); if (!ring) return;
    const snooze = e.target.closest('[data-ring-snooze]');
    if (snooze) {
      state.settings.alarmSnooze = { ...(state.settings.alarmSnooze || {}), [ring.dataset.alarm]: Date.now() + Number(snooze.dataset.ringSnooze) * 60000 };
      save(); toast(`Snoozed for ${snooze.dataset.ringSnooze} minutes`);
    }
    if (snooze || e.target.closest('[data-ring-dismiss]')) { ring._stop?.(); ring.remove(); }   // only this window's sound
  });

  /* =====================================================================
     3. EXAM TIMETABLE  (PDF import, toggles, link to Exams + Countdowns)
     ===================================================================== */

  /**
   * Keep the normal Exams list (state.exams) in step with the timetable.
   * Every entry that is switched ON owns one exam record (source:'timetable').
   * That is what makes the exam show up automatically in
   *   - Countdowns (and each module's Countdowns tab)   - the Calendar
   *   - Exams & Results                                  - exam preparation
   * Switching an entry OFF removes that exam again - unless the student has
   * already typed marks/grade into it, then the record is kept (detached).
   * Safe to call as often as needed.
   */
  function syncTimetableExams() {
    const tt = state.examTimetable;
    if (!tt) {
      // Timetable removed: take away every exam that came from it.
      state.exams = state.exams.filter((e) => e.source !== 'timetable' || hasResultData(e));
      state.exams.forEach((e) => { if (e.source === 'timetable') { delete e.ttEntryId; e.source = 'timetable-detached'; } });
      return;
    }
    const keep = new Set();
    for (const entry of tt.entries) {
      let exam = state.exams.find((e) => e.ttEntryId === entry.id);
      if (entry.enabled) {
        // The student deleted the exam from the Results tab by hand -> respect that and switch the toggle off.
        if (!exam && entry.examId) { entry.enabled = false; entry.examId = ''; continue; }
        if (!exam) {
          exam = { id: uid(), status: 'Scheduled', marks: '', grade: '', credits: '', remarks: '', createdAt: new Date().toISOString() };
          state.exams.push(exam); entry.examId = exam.id;
        }
        Object.assign(exam, { name: `${entry.title} Exam`, moduleId: entry.moduleId || '', date: entry.date, time: entry.time || '', endTime: entry.endTime || '', venue: entry.venue || '', source: 'timetable', ttEntryId: entry.id });
        keep.add(exam.id);
      } else if (exam) {
        if (hasResultData(exam)) { exam.source = 'timetable-detached'; delete exam.ttEntryId; keep.add(exam.id); }
        entry.examId = '';
      }
    }
    // Exams whose timetable row no longer exists.
    state.exams = state.exams.filter((e) => e.source !== 'timetable' || keep.has(e.id));
  }
  /** When an exam that came from the timetable is edited in the normal exam form, copy the change back into the timetable row. */
  function reflectExamIntoTimetable(exam) {
    const en = exam.ttEntryId && ttEntries().find((x) => x.id === exam.ttEntryId);
    if (!en) return;
    Object.assign(en, { moduleId: exam.moduleId || '', date: exam.date || en.date, time: exam.time || '', endTime: exam.endTime || '', venue: exam.venue || '' });
    en.matched = !!moduleById(en.moduleId);
  }
  const hasResultData = (e) => [e.marks, e.grade, e.credits, e.remarks].some((v) => v !== undefined && v !== '' && v !== null);

  /**
   * Read a PDF, analyse it and store the result.
   * 1. readPdfDocument  -> text + positions + the grey bars between exam days
   * 2. parseTimetableDocument -> one entry per exam row (table mode for real faculty timetables)
   * 3. every entry starts SWITCHED OFF; the student switches on the exams they sit.
   */
  async function importTimetable(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast('Please choose a PDF file.', 'error'); return; }
    if (file.size > 30 * 1024 * 1024) { toast('That PDF is larger than 30 MB.', 'error'); return; }
    examTab = 'Timetable'; ttError = ''; ttBusy = `Reading ${file.name}…`; ttShowAll = false; ttQuery = ''; setPage('exams');
    try {
      const buffer = await file.arrayBuffer();
      const doc = await readPdfDocument(buffer);
      ttBusy = 'Finding exam dates and modules…'; if (page === 'exams') render();
      if (doc.chars < 30) throw new Error('This PDF has no selectable text (it looks like a scanned picture), so UniDesk cannot read it. Use “Add exam row” to enter the exams by hand.');
      // "BICT" -> the timetable calls the student group "ICT": used to pick the right exam hall.
      const degree = (state.profile?.degree || '').trim();
      const groupHints = [degree, degree.replace(/^B/i, '')].filter(Boolean);
      const parsed = parseTimetableDocument({ lines: doc.lines, pages: doc.pages, modules: activeModules(), makeId: uid, groupHints });
      if (!parsed.entries.length) throw new Error('No exams were found in this PDF. Make sure it is an exam timetable with dates and times — or use “Add exam row”.');
      // A new timetable keeps the old switches where the same module sits on the same date.
      const old = ttEntries();
      parsed.entries.forEach((en) => {
        const same = old.find((o) => o.moduleId && o.moduleId === en.moduleId && o.date === en.date);
        en.enabled = !!(same && same.enabled);
      });
      await putBlob(TT_BLOB_ID, file);                                   // the PDF itself is stored (and backed up)
      state.examTimetable = { fileId: TT_BLOB_ID, fileName: file.name, fileSize: file.size, pages: doc.pageCount, uploadedAt: new Date().toISOString(), entries: parsed.entries, warnings: parsed.warnings, stats: parsed.stats, mode: parsed.mode };
      ttBusy = ''; syncTimetableExams(); save(); render();
      const mine = parsed.entries.filter((e) => e.moduleId).length;
      toast(mine ? `Found ${mine} of your exam${mine > 1 ? 's' : ''} — switch on the ones you sit` : `Read ${parsed.entries.length} exams, but none matched your modules yet`);
    } catch (error) {
      console.warn(error); ttBusy = ''; ttError = error.message || 'Could not read this PDF.'; render();
    }
  }

  /** Banner that says where the student is in their exam period. */
  function examBannerHtml() {
    const entries = ttEntries();
    const ph = timetablePhase(entries);
    if (ph.phase === 'none') return '';
    const pct = ph.total ? Math.round((ph.finished / ph.total) * 100) : 0;
    const bar = `<div class="eb-bar"><i style="width:${pct}%"></i></div><small class="eb-count">${ph.finished} of ${ph.total} exams finished</small>`;
    const when = (en) => `${describeExam(en)}`;
    let cls = 'upcoming', icon = '🗓️', title = '', text = '';
    if (ph.phase === 'live') {
      cls = 'live'; icon = '📝'; title = `${ph.current.title} exam is in progress`;
      text = `Ends at ${clock12(ph.current.endTime || examWindow(ph.current).end.toTimeString().slice(0, 5))}. You can do this — stay calm!`;
    } else if (ph.phase === 'between') {
      cls = 'between'; icon = '✅'; title = `${ph.lastEnded.title} exam is over`;
      text = `Next: ${ph.next.title} — ${when(ph.next)} (${relText(examWindow(ph.next).start.getTime() - Date.now())}).`;
    } else if (ph.phase === 'lastOver') {
      cls = 'between'; icon = '✅'; title = `Your last exam (${ph.lastEnded.title}) is over`;
      text = `Your exam timetable completes at ${clock12('19:00')} today.`;
    } else if (ph.phase === 'allDone') {
      cls = 'done'; icon = '🎉'; title = 'All your exams are over!';
      text = `You finished ${ph.total} exam${ph.total > 1 ? 's' : ''}. Enjoy a well-earned break.`;
    } else {
      title = `Next exam: ${ph.next.title}`;
      text = `${when(ph.next)} — ${relText(examWindow(ph.next).start.getTime() - Date.now())}.`;
    }
    return `<div class="exam-banner ${cls}"><span class="eb-icon">${icon}</span><div class="eb-txt"><strong>${esc(title)}</strong><span>${esc(text)}</span></div><div class="eb-side">${bar}</div></div>`;
  }

  /** One row of the timetable list. */
  function ttRow(en) {
    const st = examStatus(en);
    const win = examWindow(en);
    const label = { upcoming: relText(win.start.getTime() - Date.now()), today: 'Today', live: 'In progress', done: 'Finished ✓' }[st];
    const mod = en.moduleId && moduleById(en.moduleId);
    const picker = `<select class="select-small tt-mod" data-tt-module="${en.id}" aria-label="Module for ${esc(en.title)}">${moduleOptions(activeModules(), en.moduleId, { first: [['', en.moduleId ? 'Not linked' : 'Link to my module…']] })}</select>`;
    const meta = [en.code, en.venue, en.isRepeat ? 'Repeat sitting' : ''].filter(Boolean).map(esc).join(' · ');
    return `<div class="tt-row ${en.enabled ? 'on' : ''} st-${st}" data-flash="tt:${en.id}" ${mod ? `style="--m:${esc(mod.color)}"` : ''}>
      <label class="tt-switch" title="${en.enabled ? 'You are sitting this exam' : 'Switch on if you are sitting this exam'}"><input type="checkbox" class="switch" data-tt-toggle="${en.id}" ${en.enabled ? 'checked' : ''} aria-label="I am sitting ${esc(en.title)}"></label>
      <div class="tt-time"><strong>${clock12(en.time)}</strong><small>${en.endTime ? '– ' + clock12(en.endTime) + (en.endGuessed ? ' (est.)' : '') : ''}</small></div>
      <div class="tt-main"><strong>${esc(en.title)}</strong><small>${meta || '&nbsp;'}</small></div>
      <div class="tt-link">${en.moduleId ? `<span class="cd-mod" style="--m:${esc(mod ? mod.color : '#7d98ff')}">${esc(mod ? mod.name : 'Module')}</span>` : picker}</div>
      <span class="tt-status ${st}">${label}</span>
      <button class="icon-btn" data-tt-edit="${en.id}" aria-label="Edit row" title="Edit">${svgi('edit', 17)}</button></div>`;
  }

  /** Rows the student should see: by default only the ones linked to their own modules (plus anything switched on or added by hand). */
  function ttVisibleEntries() {
    const q = ttQuery.trim().toLowerCase();
    return [...ttEntries()]
      .filter((e) => ttShowAll || e.moduleId || e.enabled || e.manual)
      .filter((e) => !q || [e.title, e.code, e.venue, e.group, e.date].join(' ').toLowerCase().includes(q))
      .sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
  }

  /** The list of exams grouped by day (re-drawn alone while typing in the search box, so the box keeps focus). */
  function ttListHtml() {
    const entries = ttVisibleEntries();
    if (!entries.length) return `<p class="p-hint" style="padding:20px 4px">${ttQuery ? 'No exam matches your search.' : 'None of the subjects in this PDF match your modules yet. Turn on “Show every subject in the PDF” to see all of them, or add your modules first.'}</p>`;
    const groups = {}; entries.forEach((e) => (groups[e.date] = groups[e.date] || []).push(e));
    return Object.keys(groups).sort().map((d) => `<div class="tt-day"><div class="tt-day-head"><strong>${new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</strong><span>${groups[d].length} exam${groups[d].length > 1 ? 's' : ''}</span></div>${groups[d].map(ttRow).join('')}</div>`).join('');
  }

  /** The "Timetable" tab of the Exams page. */
  function renderTimetableTab() {
    const tt = state.examTimetable;
    const upload = `<label class="tt-drop" data-tt-drop><input type="file" accept="application/pdf,.pdf" data-tt-file hidden><span class="tt-drop-ico">${svgi('upload', 30)}</span><strong>${tt ? 'Replace the timetable PDF' : 'Upload your exam timetable (PDF)'}</strong><small>Drop the PDF here or click to choose it. UniDesk reads the dates, times and modules for you.</small></label>`;
    if (ttBusy) return `<div class="tt-busy"><div class="spinner"></div><strong>${esc(ttBusy)}</strong><small>This takes a few seconds.</small></div>`;
    const err = ttError ? `<div class="tt-alert error">${esc(ttError)}</div>` : '';
    if (!tt) {
      return `${err}${upload}<div class="tt-how"><div><b>1</b><span>Upload the PDF</span></div><div><b>2</b><span>UniDesk finds your modules, dates and times</span></div><div><b>3</b><span>Switch on the exams you are sitting</span></div><div><b>4</b><span>Countdowns & reminders are created for you</span></div></div><p class="p-hint" style="text-align:center">Your PDF stays on this computer and is included in your UniDesk backup. <button class="text-link" data-tt-add>Add an exam row by hand</button></p>`;
    }
    const all = ttEntries();
    const mine = all.filter((e) => e.moduleId).length, on = all.filter((e) => e.enabled).length, hidden = all.length - all.filter((e) => ttShowAll || e.moduleId || e.enabled || e.manual).length;
    const unlinkedOn = all.filter((e) => e.enabled && !e.moduleId).length;
    const warn = (tt.warnings || []).filter((w) => !/could not be matched/.test(w)).map((w) => `<div class="tt-alert">${esc(w)}</div>`).join('');
    return `${err}<div class="tt-head"><div class="tt-file"><span class="tt-file-ico">${svgi('files', 22)}</span><div><strong>${esc(tt.fileName)}</strong><small>${tt.pages} page${tt.pages > 1 ? 's' : ''} · ${bytesText(tt.fileSize || 0)} · added ${fmtDate(tt.uploadedAt.slice(0, 10))}</small></div></div>
        <div class="tt-actions"><button class="button button-secondary" data-tt-view>${svgi('search', 16)} View PDF</button><button class="button button-secondary" data-tt-add>${svgi('plus', 16)} Add exam row</button><button class="button button-quiet" data-tt-remove>Remove timetable</button></div></div>
      <div class="cd-stats"><span><b>${mine}</b> of your subjects found</span><span><b>${on}</b> switched on</span><span>${all.length} subjects in the PDF</span>${unlinkedOn ? `<span class="warn"><b>${unlinkedOn}</b> switched on without a module</span>` : ''}</div>
      <div class="tt-toolbar"><input class="filter-input tt-search" type="search" data-tt-search placeholder="Search subject, code or date…" value="${esc(ttQuery)}" aria-label="Search the timetable"><label class="tt-showall"><input type="checkbox" class="switch" data-tt-showall ${ttShowAll ? 'checked' : ''}><span>Show every subject in the PDF${hidden ? ` <em>(${hidden} hidden)</em>` : ''}</span></label><div><button class="button button-secondary" data-tt-allon>Turn on all of mine</button><button class="button button-quiet" data-tt-alloff>Turn all off</button></div></div>
      <p class="p-hint" style="margin:0 0 14px">Switch on the exams <b>you are sitting</b>. Only those get countdowns, calendar entries and reminders.</p>
      ${warn}
      <div class="tt-list" id="ttList">${ttListHtml()}</div>
      <div class="tt-replace">${upload}</div>`;
  }

  /** Add / edit one timetable row. */
  function openTtForm(id) {
    const en = id ? ttEntries().find((e) => e.id === id) : null;
    const v = en || { title: '', moduleId: '', date: todayISO(), time: '09:00', endTime: '11:00', venue: '' };
    showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>${en ? 'Edit exam row' : 'Add exam row'}</h2><button class="icon-btn" data-close-modal>×</button></div>
      <form id="ttForm"><div class="modal-body"><div class="form-grid">
        <div class="form-field full"><label>Module</label><select name="moduleId">${moduleOptions(activeModules(), v.moduleId, { first: [['', 'Not linked to a module']], label: (m) => m.name + (m.code ? ' · ' + m.code : '') })}</select></div>
        <div class="form-field full"><label>Exam title *</label><input name="title" required value="${esc(v.title)}" placeholder="Subject name"></div>
        <div class="form-field"><label>Date *</label><input type="date" name="date" required value="${esc(v.date)}"></div>
        <div class="form-field"><label>Venue / hall</label><input name="venue" value="${esc(v.venue || '')}" placeholder="Hall A"></div>
        <div class="form-field"><label>Start time *</label><input type="time" name="time" required value="${esc(v.time || '')}"></div>
        <div class="form-field"><label>End time</label><input type="time" name="endTime" value="${esc(v.endTime || '')}"></div></div></div>
        <div class="modal-foot">${en ? '<button type="button" class="button button-danger" id="ttDelete" style="margin-right:auto">Delete row</button>' : ''}<button type="button" class="button button-quiet" data-close-modal>Cancel</button><button class="button button-primary" type="submit">${en ? 'Save' : 'Add'}</button></div></form></div>`);
    $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
    const finish = () => { syncTimetableExams(); save(); closeModal(); render(); };
    if (en) $('#ttDelete').onclick = () => { state.examTimetable.entries = state.examTimetable.entries.filter((e) => e.id !== en.id); finish(); toast('Row deleted'); };
    $('#ttForm').onsubmit = (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.currentTarget).entries());
      if (f.endTime && f.endTime <= f.time) { toast('End time must be after the start time.', 'error'); return; }
      const m = moduleById(f.moduleId);
      const data = { moduleId: f.moduleId, title: f.title.trim() || (m ? m.name : 'Exam'), date: f.date, time: f.time, endTime: f.endTime || '', venue: f.venue.trim(), matched: !!m, endGuessed: false, needsTime: false };
      if (en) Object.assign(en, data);
      else {
        if (!state.examTimetable) state.examTimetable = { fileId: '', fileName: 'Added by hand', fileSize: 0, pages: 0, uploadedAt: new Date().toISOString(), entries: [], warnings: [] };
        state.examTimetable.entries.push({ id: uid(), enabled: true, manual: true, ...data });
      }
      finish();
    };
  }

  /** Show the stored PDF in a new window. */
  async function viewTimetablePdf() {
    const blob = await getBlob(TT_BLOB_ID);
    if (!blob) { toast('The PDF file is not stored on this computer any more. Upload it again.', 'error'); return; }
    const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* =====================================================================
     4. EXAMS PAGE  - the old page becomes the "Results" tab
     ===================================================================== */
  function renderExams() {
    const tabs = [['Results', 'Results & records'], ['Timetable', 'Exam timetable']];
    const heading = renderHeading('ASSESSMENT TRACKER', 'Exams & Results', 'Import your exam timetable, track every exam and record your results.', examTab === 'Timetable' ? `<button class="button button-primary" data-tt-add>${svgi('plus', 16)} Add exam row</button>` : '<button class="button button-primary" data-add="exam">＋ Add examination</button>');
    return `${heading}${examBannerHtml()}<div class="tabs exam-tabs">${tabs.map(([k, l]) => `<button class="tab-btn ${examTab === k ? 'active' : ''}" data-exam-tab="${k}">${l}${k === 'Timetable' && ttEntries().filter((e) => e.enabled).length ? `<span class="tab-badge ok">${ttEntries().filter((e) => e.enabled).length}</span>` : ''}</button>`).join('')}</div>${examTab === 'Timetable' ? renderTimetableTab() : renderExamResults()}`;
  }

  /* ---------- clicks, changes and drag & drop on the Exams page ---------- */
  $('#pageContent').addEventListener('click', (e) => {
    const c = (s) => e.target.closest(s); let el;
    if ((el = c('[data-exam-tab]'))) { examTab = el.dataset.examTab; render(); return; }
    if (c('[data-tt-add]')) { examTab = 'Timetable'; openTtForm(); return; }
    if ((el = c('[data-tt-edit]'))) { openTtForm(el.dataset.ttEdit); return; }
    if (c('[data-tt-view]')) { viewTimetablePdf(); return; }
    if (c('[data-tt-drop]') && !e.target.closest('input')) { e.preventDefault(); $('#ttPdfInput').click(); return; }
    if (c('[data-tt-allon]')) { ttEntries().forEach((en) => { if (en.moduleId) en.enabled = true; }); syncTimetableExams(); save(); render(); toast('All matched exams switched on'); return; }
    if (c('[data-tt-alloff]')) { ttEntries().forEach((en) => { en.enabled = false; }); syncTimetableExams(); save(); render(); toast('All exams switched off'); return; }
    if (c('[data-tt-remove]')) {
      showModal(`<div class="modal"><div class="modal-head"><h2>Remove timetable?</h2><button class="icon-btn" data-close-modal>×</button></div><div class="modal-body"><p style="color:var(--bright)">This removes the PDF, all rows and the countdowns created from them. Exams where you already typed marks are kept.</p></div><div class="modal-foot"><button class="button button-quiet" data-close-modal>Cancel</button><button class="button button-danger" id="ttRemoveYes">Remove</button></div></div>`);
      $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
      $('#ttRemoveYes').onclick = async () => { state.examTimetable = null; syncTimetableExams(); try { await deleteBlob(TT_BLOB_ID); } catch (er) { /* ok */ } save(); closeModal(); render(); toast('Timetable removed'); };
    }
  });
  // A <label> that wraps a hidden file input would open the chooser twice, so the input lives in workspace.html (#ttPdfInput).
  $('#ttPdfInput').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; importTimetable(f); });
  $('#alarmSoundInput').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; importAlarmSound(f); });
  // live search: only the list is re-drawn, so the search box keeps the cursor
  $('#pageContent').addEventListener('input', (e) => {
    if (!e.target.matches('[data-tt-search]')) return;
    ttQuery = e.target.value;
    const box = $('#ttList'); if (box) box.innerHTML = ttListHtml();
  });
  $('#pageContent').addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-tt-showall]')) { ttShowAll = t.checked; render(); return; }
    if (t.matches('[data-tt-file]')) { const f = t.files[0]; t.value = ''; importTimetable(f); return; }
    if (t.matches('[data-tt-toggle]')) {
      // THE TOGGLE: on = this exam is "considered" (countdown + reminders), off = ignored.
      const en = ttEntries().find((x) => x.id === t.dataset.ttToggle); if (!en) return;
      en.enabled = t.checked;
      syncTimetableExams(); save(); render();
      toast(en.enabled ? `${en.title} exam added to your countdowns` : `${en.title} exam switched off`);
      return;
    }
    if (t.matches('[data-tt-module]')) {
      const en = ttEntries().find((x) => x.id === t.dataset.ttModule), m = moduleById(t.value); if (!en) return;
      en.moduleId = t.value; en.matched = !!m; if (m) en.title = m.name;
      syncTimetableExams(); save(); render(); return;
    }
    if (t.matches('[data-sound-file]')) { const f = t.files[0]; t.value = ''; importAlarmSound(f); }
  });
  // drag & drop a PDF (or a sound file) onto the drop zones
  $('#pageContent').addEventListener('dragover', (e) => { const z = e.target.closest('[data-tt-drop],[data-sound-drop]'); if (z) { e.preventDefault(); z.classList.add('over'); } });
  $('#pageContent').addEventListener('dragleave', (e) => { e.target.closest('[data-tt-drop],[data-sound-drop]')?.classList.remove('over'); });
  $('#pageContent').addEventListener('drop', (e) => {
    const pdf = e.target.closest('[data-tt-drop]'), snd = e.target.closest('[data-sound-drop]');
    if (pdf) { e.preventDefault(); pdf.classList.remove('over'); importTimetable(e.dataTransfer.files[0]); }
    if (snd) { e.preventDefault(); snd.classList.remove('over'); importAlarmSound(e.dataTransfer.files[0]); }
  });

  /* =====================================================================
     5. NOTIFICATIONS & REMINDERS PAGE
     ===================================================================== */
  const WEEKDAYS = [['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat'], ['0', 'Sun']];

  function alarmRow(a) {
    const next = nextAlarmAt(a);
    const nextText = !a.enabled ? 'Off' : next ? `Next: ${stamp(next)} (${relText(next - Date.now())})` : 'No upcoming ring';
    return `<div class="al-row ${a.enabled ? '' : 'off'}"><div class="al-time">${clock12(a.time)}</div><div class="al-main"><strong>${esc(a.title)}</strong><small>${esc(describeRepeat(a))}${describeAudio(a.audio) ? ' · ' + esc(describeAudio(a.audio)) : ''}</small><small class="al-next">${nextText}</small>${noteBlock(`al:${a.id}`, a.title)}</div>
      <input type="checkbox" class="switch" data-al-toggle="${a.id}" ${a.enabled ? 'checked' : ''} aria-label="Turn ${esc(a.title)} on or off">
      <button class="icon-btn" data-al-edit="${a.id}" aria-label="Edit">${svgi('edit', 17)}</button><button class="icon-btn" data-al-del="${a.id}" aria-label="Delete">${svgi('trash', 17)}</button></div>`;
  }

  function renderReminders() {
    const ns = getNotifSound(), act = getActivityCfg(), cfg = getAlarmCfg(), ex = getExamRem(), perm = 'Notification' in window ? Notification.permission : 'unsupported';
    const alarms = [...(state.alarms || [])].sort((a, b) => a.time.localeCompare(b.time));
    const enabledExams = ttEntries().filter((e) => e.enabled);
    const upcoming = examPlanNow(ex).filter((p) => p.at > Date.now());
    const sounds = [...SOUND_NAMES, ...(cfg.customName ? [['custom', cfg.customName]] : [])];
    return `<div class="rm-page">${renderHeading('NEVER MISS A THING', 'Notifications & Reminders', 'Set alarms, choose your alert sound and let UniDesk remind you before every exam.', `<button class="button button-primary" data-al-new>${svgi('plus', 16)} New reminder</button>`)}
    <div class="st-grid">
      <section class="st-card"><h3>Alarm sound</h3><p>The sound used when a reminder alarm rings. Pick one, or use a sound from your device. (Notifications have their own sound below.)</p>
        <div class="snd-list">${sounds.map(([k, l]) => `<div class="snd-row ${cfg.sound === k ? 'on' : ''}"><button class="snd-pick" data-snd-pick="${k}" aria-pressed="${cfg.sound === k}"><i></i><span class="snd-name" title="${esc(l)}">${esc(l)}</span>${k === 'custom' ? '<em>your sound</em>' : ''}</button><button class="snd-play" data-snd-play="${k}" aria-label="Preview ${esc(l)}">${svgi('play', 16)}<span>Preview</span></button></div>`).join('')}</div>
        <label class="snd-add" data-sound-drop><input type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac" data-sound-file hidden>${svgi('upload', 20)}<span><strong>${cfg.customName ? 'Choose a different sound' : 'Use a sound from your device'}</strong><small>MP3, WAV, OGG or M4A · up to 12 MB · saved inside your backup</small></span></label>
        ${cfg.customName ? `<div class="row-btns" style="margin-top:10px"><button class="button button-quiet" data-snd-remove>Remove “${esc(cfg.customName.length > 28 ? cfg.customName.slice(0, 26) + '…' : cfg.customName)}”</button></div>` : ''}
        <div class="ae ae-card" id="cardAudio"></div>
        <div class="st-row pr" style="margin-top:14px"><span class="st-txt"><strong>Volume</strong></span><div class="range-ctl"><input type="range" class="range" min="10" max="100" value="${Math.round(cfg.volume * 100)}" data-snd-volume><b class="range-val">${Math.round(cfg.volume * 100)}%</b></div></div>
        <div class="row-btns" style="margin-top:10px"><button class="button button-secondary" data-al-test>${svgi('bell', 16)} Test alarm</button></div></section>
      <section class="st-card"><h3>Desktop notifications</h3><p>Pop-up alerts from Windows, even when UniDesk is in the background.</p>
        <label class="st-row"><span class="st-txt"><strong>Show desktop notifications</strong><small>${window.parent.Capacitor ? 'Android delivers your alerts' : perm === 'granted' ? 'Allowed on this computer' : perm === 'denied' ? 'Blocked — allow notifications for UniDesk in Windows settings' : perm === 'unsupported' ? 'Not supported here' : 'You will be asked for permission'}</small></span><input type="checkbox" class="switch" data-rem-desktop ${getRem().desktop ? 'checked' : ''}></label>
        <div class="row-btns" style="margin-top:12px"><button class="button button-secondary" data-notif-test>Send a test notification</button></div>
        <p class="st-note" style="margin-top:16px">⚠️ Alarms and reminders ring while UniDesk is <b>open</b> (a minimised window is fine). If you close UniDesk completely, nothing can ring until you open it again.</p></section>
      <section class="st-card wide"><h3>Notification sound</h3><p>A short sound for notifications such as exam reminders. It is separate from your alarm sound and alarm tracks, which are not changed.</p>
        <label class="st-row"><span class="st-txt"><strong>Play a sound with notifications</strong><small>${ns.enabled ? 'Exam reminders play your notification sound' : 'Notifications are silent'}${ex.sound ? '' : ' · exam reminders have their sound switched off below'}</small></span><input type="checkbox" class="switch" data-nsnd-enabled ${ns.enabled ? 'checked' : ''}></label>
        <label class="st-row"><span class="st-txt"><strong>Also for app activity messages</strong><small>Created, edited and deleted pop-ups (off by default so they stay quiet)</small></span><input type="checkbox" class="switch" data-nsnd-activity ${ns.activity ? 'checked' : ''}></label>
        <div class="snd-list">${[...NOTIF_SOUNDS, ...(ns.customName ? [['custom', ns.customName]] : [])].map(([k, l]) => `<div class="snd-row ${ns.sound === k ? 'on' : ''}"><button class="snd-pick" data-nsnd-pick="${k}" aria-pressed="${ns.sound === k}"><i></i><span class="snd-name" title="${esc(l)}">${esc(l)}</span>${k === 'custom' ? '<em>your sound</em>' : ''}</button><button class="snd-play" data-nsnd-play="${k}" aria-label="Preview ${esc(l)}">${svgi('play', 16)}<span>Preview</span></button></div>`).join('')}</div>
        <label class="snd-add" data-nsound-drop><input type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac" data-nsound-file hidden>${svgi('upload', 20)}<span><strong>${ns.customName ? 'Choose a different notification sound' : 'Use your own notification sound'}</strong><small>MP3, WAV, OGG or M4A · up to 5 MB and ${NOTIF_MAX_SECONDS} seconds · saved inside your backup</small></span></label>
        ${ns.customName ? `<div class="row-btns" style="margin-top:10px"><button class="button button-quiet" data-nsnd-remove>Remove “${esc(ns.customName.length > 28 ? ns.customName.slice(0, 26) + '…' : ns.customName)}”</button></div>` : ''}
        <div class="st-row pr" style="margin-top:14px"><span class="st-txt"><strong>Volume</strong></span><div class="range-ctl"><input type="range" class="range" min="10" max="100" value="${Math.round(ns.volume * 100)}" data-nsnd-volume><b class="range-val">${Math.round(ns.volume * 100)}%</b></div></div>
        <div class="row-btns" style="margin-top:10px"><button class="button button-secondary" data-notif-test>Send a test notification</button></div></section>
      <section class="st-card wide"><h3>App activity notifications <span class="tag ${act.inApp || act.desktop ? 'ok' : ''}">${ACTIVITY_SECTIONS.filter((s) => act.sections[s.key]).length} of ${ACTIVITY_SECTIONS.length} sections on</span></h3><p>Short messages when you add, edit or delete something important. Autosaves and timers never send one, and repeats are merged.</p>
        <label class="st-row"><span class="st-txt"><strong>In-app pop-ups</strong><small>Small messages inside UniDesk</small></span><input type="checkbox" class="switch" data-act-inapp ${act.inApp ? 'checked' : ''}></label>
        <label class="st-row"><span class="st-txt"><strong>Windows desktop notifications</strong><small>${perm === 'denied' ? 'Blocked — allow notifications for UniDesk in Windows settings' : perm === 'unsupported' ? 'Not supported here' : 'Also show a Windows pop-up (off by default)'}</small></span><input type="checkbox" class="switch" data-act-desktop ${act.desktop ? 'checked' : ''}></label>
        <h4 class="st-sub">Notify me about</h4>
        ${ACTIVITY_SECTIONS.map((s) => `<label class="st-row"><span class="st-txt"><strong>${esc(s.label)}</strong><small>${esc(s.hint)}</small></span><input type="checkbox" class="switch" data-act-sec="${s.key}" ${act.sections[s.key] ? 'checked' : ''}></label>`).join('')}
        <div class="row-btns" style="margin-top:12px"><button class="button button-secondary" data-act-test>Send a test activity notification</button></div></section>
      <section class="st-card wide"><div class="st-card-head"><div><h3>My reminders</h3><p style="margin:0">Alarms that ring at the time you choose — once or on repeat.</p></div><button class="button button-primary" data-al-new>${svgi('plus', 16)} New reminder</button></div>
        <div class="al-list">${alarms.map(alarmRow).join('') || `<div class="p-hint" style="padding:18px 4px">No reminders yet. Create one for your morning study hour, a lab report, or anything you must not forget.</div>`}</div></section>
      <section class="st-card wide"><h3>Exam reminders <span class="tag ${enabledExams.length ? 'ok' : ''}">${enabledExams.length} exam${enabledExams.length === 1 ? '' : 's'} switched on</span></h3><p>When you switch an exam on in the <button class="text-link" data-goto-timetable>Exam timetable</button>, UniDesk sets up all of these reminders for it automatically.</p>
        <label class="st-row"><span class="st-txt"><strong>Automatic exam reminders</strong><small>Turn every exam reminder on or off at once</small></span><input type="checkbox" class="switch" data-exrem-enabled ${ex.enabled ? 'checked' : ''}></label>
        <label class="st-row"><span class="st-txt"><strong>Play a sound</strong><small>Uses your notification sound (set above)</small></span><input type="checkbox" class="switch" data-exrem-sound ${ex.sound ? 'checked' : ''}></label>
        <h4 class="st-sub">Remind me</h4><div class="seg multi lead-chips">${EXAM_LEADS.map((l) => `<button type="button" class="${ex.leads[l.key] ? 'on' : ''}" data-exrem-lead="${l.key}" title="${esc(l.hint)}">${esc(l.label)}</button>`).join('')}</div>
        <h4 class="st-sub">Your own times <small>(${ex.customLeads.length} of ${MAX_CUSTOM_LEADS})</small></h4>
        <p class="st-note" style="margin:0 0 12px">Add any time before the exam start, for example 45 minutes, 2 hours or 10 days. This only decides <b>when</b> you are reminded — the alarm sound is chosen above.</p>
        <div class="al-list">${ex.customLeads.map((l) => `<div class="al-row ${l.enabled ? '' : 'off'}"><div class="al-main"><strong>${esc(describeLead(l))}</strong><small>${l.enabled ? 'On' : 'Off'}</small></div>
          <input type="checkbox" class="switch" data-exlead-toggle="${esc(l.id)}" ${l.enabled ? 'checked' : ''} aria-label="Turn ${esc(describeLead(l))} on or off">
          <button class="icon-btn" data-exlead-edit="${esc(l.id)}" aria-label="Edit ${esc(describeLead(l))}">${svgi('edit', 17)}</button><button class="icon-btn" data-exlead-del="${esc(l.id)}" aria-label="Delete ${esc(describeLead(l))}">${svgi('trash', 17)}</button></div>`).join('') || '<p class="p-hint">No custom times yet.</p>'}</div>
        <div class="row-btns" style="margin-top:12px"><button class="button button-secondary" data-exlead-new ${ex.customLeads.length >= MAX_CUSTOM_LEADS ? 'disabled' : ''}>${svgi('plus', 16)} Add a time</button></div>
        <h4 class="st-sub">Coming up ${upcoming.length ? `<small>(${upcoming.length} scheduled)</small>` : ''}</h4>
        ${enabledExams.length ? (ex.enabled ? `<div class="plan-list">${upcoming.slice(0, planAll ? upcoming.length : 12).map((p) => `<div class="plan-row"><span class="plan-when">${stamp(p.at)}</span><div><strong>${esc(p.title)}</strong><small>${esc(p.body)}</small>${noteBlock(p.key, p.title)}</div></div>`).join('') || '<p class="p-hint">All reminders for your switched-on exams have already passed.</p>'}${upcoming.length > 12 ? `<button type="button" class="text-link" data-plan-all>${planAll ? 'Show fewer' : `Show ${upcoming.length - 12} more`}</button>` : ''}</div>` : '<p class="p-hint">Automatic exam reminders are switched off.</p>') : `<p class="p-hint">No exam is switched on yet. <button class="text-link" data-goto-timetable>Open the exam timetable ↗</button></p>`}</section>
      <section class="st-card wide"><div class="st-card-head"><h3>Recent alerts</h3>${(state.alertLog || []).length ? '<button class="button button-quiet" data-log-clear>Clear</button>' : ''}</div>
        <div class="log-list">${(state.alertLog || []).slice(0, 12).map((a) => `<div class="log-row ${esc(a.kind)}"><span class="log-dot"></span><div><strong>${esc(a.title)}</strong><small>${esc(a.body || '')}</small>${noteBlock(a.ref || `log:${a.id}`, a.title)}</div><time>${stamp(a.at)}</time></div>`).join('') || '<p class="p-hint">Alerts that ring will be listed here.</p>'}</div></section>
    </div></div>`;
  }

  /** Trim + play settings on the Alarm sound card. Called after the page is drawn. */
  function mountCardAudio() {
    const root = $('#cardAudio'); if (!root) return;
    const cfg = getAlarmCfg();
    mountAudioEditor(root, {
      card: true, esc, value: { ...(cfg.audio || {}), sound: cfg.sound },
      sounds: () => soundChoices().filter((c) => c.key === cfg.sound),
      load: loadSound, ctx: getAudioCtx, volume: () => getAlarmCfg().volume,
      previewBuiltin: (key, onEnd) => startSound({ sound: key, plays: 1, onEnd }),
      onChange: ({ start, end, mode, count, stopTime, fileName }) => {
        state.settings.alarm = { ...getAlarmCfg(), audio: { start, end, mode, count, stopTime, fileName } };
        save();
      },
    });
  }

  /** Add / edit one custom exam reminder time. */
  function openLeadForm(id) {
    const R = getExamRem(), cur = id ? R.customLeads.find((l) => l.id === id) : null;
    if (id && !cur) return;
    const v = cur || { amount: 2, unit: 'hour' };
    showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>${cur ? 'Edit reminder time' : 'Add a reminder time'}</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div>
      <form id="leadForm"><div class="modal-body"><div class="form-grid">
        <div class="form-field"><label for="leadAmount">How long before the exam? *</label><input id="leadAmount" type="number" name="amount" min="1" step="1" required value="${esc(v.amount)}"></div>
        <div class="form-field"><label for="leadUnit">Unit</label><select id="leadUnit" name="unit">${['minute', 'hour', 'day', 'week'].map((u) => `<option value="${u}" ${v.unit === u ? 'selected' : ''}>${u}s</option>`).join('')}</select></div>
        <p class="st-note full" style="margin:0">UniDesk reminds you this long before each exam you have switched on. Up to 12 weeks.</p></div></div>
        <div class="modal-foot"><button type="button" class="button button-quiet" data-close-modal>Cancel</button><button class="button button-primary" type="submit">${cur ? 'Save' : 'Add reminder time'}</button></div></form></div>`);
    $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
    $('#leadForm').onsubmit = (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.currentTarget).entries());
      const res = validateCustomLead({ amount: f.amount, unit: f.unit }, R.customLeads, id);
      if (!res.ok) { toast(res.error, 'error'); return; }
      const customLeads = cur ? R.customLeads.map((l) => (l.id === id ? { ...l, ...res.lead } : l)) : [...R.customLeads, { id: uid(), ...res.lead, enabled: true }];
      closeModal(); updateExamRem({ customLeads }); toast(cur ? 'Reminder time updated' : 'Reminder time added');
    };
  }

  /** New / edit alarm form. */
  function openAlarmForm(id) {
    const a = id ? (state.alarms || []).find((x) => x.id === id) : null;
    const v = a || { title: '', time: '07:30', date: '', repeat: [], note: '' };
    const mode = v.date || !v.repeat.length ? 'once' : 'repeat';
    showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>${a ? 'Edit reminder' : 'New reminder'}</h2><button class="icon-btn" data-close-modal>×</button></div>
      <form id="alarmForm"><div class="modal-body"><div class="form-grid">
        <div class="form-field full"><label>What should we remind you about? *</label><input name="title" required value="${esc(v.title)}" placeholder="Morning revision, submit lab report…"></div>
        <div class="form-field"><label>Time *</label><input type="time" name="time" required value="${esc(v.time)}"></div>
        <div class="form-field"><label>Repeat</label><div class="seg" role="group"><button type="button" data-al-mode="once" class="${mode === 'once' ? 'on' : ''}">Once</button><button type="button" data-al-mode="repeat" class="${mode === 'repeat' ? 'on' : ''}">Repeat</button></div></div>
        <div class="form-field full" data-al-once ${mode === 'repeat' ? 'hidden' : ''}><label>Date <small style="color:var(--dim)">(leave empty for the next time this clock time comes)</small></label><input type="date" name="date" value="${esc(v.date)}"></div>
        <div class="form-field full" data-al-days ${mode === 'once' ? 'hidden' : ''}><label>On these days</label><div class="wd-row">${WEEKDAYS.map(([n, l]) => `<label class="wd"><input type="checkbox" name="wd" value="${n}" ${v.repeat.includes(Number(n)) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        <div class="form-field full"><label>Note (optional)</label><textarea name="note" rows="3" maxlength="${MAX_NOTE}" placeholder="Shown when the reminder rings">${esc(v.note || '')}</textarea></div><div class="form-field full ae" id="alarmAudio"></div></div></div>
        <div class="modal-foot"><button type="button" class="button button-quiet" data-close-modal>Cancel</button><button class="button button-primary" type="submit">${a ? 'Save' : 'Create reminder'}</button></div></form></div>`);
    $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
    let chosen = mode;
    const editor = mountAudioEditor($('#alarmAudio'), {
      value: a?.audio, esc, sounds: soundChoices, load: loadSound, ctx: getAudioCtx,
      volume: () => getAlarmCfg().volume, importTrack, removeTrack,
      previewBuiltin: (key, onEnd) => startSound({ sound: key === 'default' ? undefined : key, plays: 1, onEnd }),
    });
    $$('[data-al-mode]').forEach((b) => (b.onclick = () => { chosen = b.dataset.alMode; $$('[data-al-mode]').forEach((x) => x.classList.toggle('on', x === b)); $('[data-al-once]').hidden = chosen !== 'once'; $('[data-al-days]').hidden = chosen !== 'repeat'; }));
    $('#alarmForm').onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget), f = Object.fromEntries(fd.entries());
      const days = fd.getAll('wd').map(Number);
      let date = '', repeat = [];
      if (chosen === 'repeat') { if (!days.length) { toast('Pick at least one day.', 'error'); return; } repeat = days; }
      else {
        // "Once" without a date: the next time this clock time arrives (today if still ahead, otherwise tomorrow).
        date = f.date || (() => { const d = new Date(); const [h, m] = f.time.split(':').map(Number); if (new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m) <= d) d.setDate(d.getDate() + 1); return localISO(d); })();
      }
      const sound = editor.getValue();
      if (sound.error) { toast(sound.error, 'error'); return; }
      const data = { audio: sound.value, title: f.title.trim(), time: f.time, date, repeat, note: (f.note || '').trim(), enabled: true };
      state.alarms = state.alarms || [];
      if (a) Object.assign(a, data); else state.alarms.push({ id: uid(), createdAt: new Date().toISOString(), ...data });
      save(); closeModal(); render(); toast(a ? 'Reminder updated' : 'Reminder created');
    };
  }

  /* ---------- clicks on the Reminders page ---------- */
  $('#pageContent').addEventListener('click', (e) => {
    const c = (s) => e.target.closest(s); let el;
    if (c('[data-al-new]')) { openAlarmForm(); return; }
    if ((el = c('[data-al-edit]'))) { openAlarmForm(el.dataset.alEdit); return; }
    if ((el = c('[data-al-del]'))) {
      const a = state.alarms.find((x) => x.id === el.dataset.alDel); if (!a) return;
      showModal(`<div class="modal"><div class="modal-head"><h2>Delete reminder?</h2><button class="icon-btn" data-close-modal>×</button></div><div class="modal-body"><p style="color:var(--bright)">Delete <strong>${esc(a.title)}</strong> (${clock12(a.time)})?</p></div><div class="modal-foot"><button class="button button-quiet" data-close-modal>Cancel</button><button class="button button-danger" id="alDelYes">Delete</button></div></div>`);
      $$('[data-close-modal]').forEach((b) => (b.onclick = closeModal));
      $('#alDelYes').onclick = () => { state.alarms = state.alarms.filter((x) => x.id !== a.id); save(); closeModal(); render(); toast('Reminder deleted'); };
      return;
    }
    if (c('[data-al-test]')) { ringAlarm({ id: 'test', title: 'Test alarm', note: 'This is how your alarm sounds.' }); return; }
    if ((el = c('[data-snd-pick]'))) { state.settings.alarm = { ...getAlarmCfg(), sound: el.dataset.sndPick }; save(); render(); return; }
    if ((el = c('[data-snd-play]'))) { togglePreview(el.dataset.sndPlay); return; }
    if (c('[data-snd-remove]')) { removeAlarmSound(); return; }
    if (c('[data-snd-drop]') || (c('[data-sound-drop]') && !e.target.closest('input'))) { e.preventDefault(); $('#alarmSoundInput').click(); return; }
    if (c('[data-act-test]')) { const a = getActivityCfg(); if (!a.inApp && !a.desktop) { toast('Turn on in-app or Windows notifications first.', 'error'); return; } notifyActivity('settings', 'Activity notifications are working', 'This is a test.', { force: true, test: true }); return; }
    if (c('[data-notif-test]')) { const ln = window.parent.Capacitor?.Plugins?.LocalNotifications; if (ln) { ln.requestPermissions().then(r => r.display === 'granted' ? ln.schedule({ notifications: [{ largeIcon: 'unidesk_large', id: 1, title: 'UniDesk test notification', body: 'Phone notifications are working.' }] }) : toast('Allow UniDesk notifications in your phone settings.', 'error')); return; } fireAlert({ key: 'test-notif', title: 'UniDesk test notification', body: 'Desktop notifications are working.', kind: 'exam' }); return; }
    if ((el = c('[data-exrem-lead]'))) { const R = getExamRem(); updateExamRem({ leads: { ...R.leads, [el.dataset.exremLead]: !R.leads[el.dataset.exremLead] } }); return; }
    if (c('[data-exlead-new]')) { openLeadForm(null); return; }
    if ((el = c('[data-exlead-edit]'))) { openLeadForm(el.dataset.exleadEdit); return; }
    if ((el = c('[data-exlead-del]'))) { const R = getExamRem(); updateExamRem({ customLeads: R.customLeads.filter((l) => l.id !== el.dataset.exleadDel) }); toast('Reminder time deleted'); return; }
    if (c('[data-goto-timetable]')) { examTab = 'Timetable'; setPage('exams'); return; }
    if (c('[data-plan-all]')) { planAll = !planAll; render(); return; }
    if (c('[data-log-clear]')) { state.alertLog = []; save(); render(); return; }
  });
  $('#pageContent').addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-al-toggle]')) { const a = state.alarms.find((x) => x.id === t.dataset.alToggle); if (a) { a.enabled = t.checked; if (t.checked && a.date && new Date(`${a.date}T${a.time}:00`) < new Date()) { const d = new Date(); const [h, m] = a.time.split(':').map(Number); if (new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m) <= d) d.setDate(d.getDate() + 1); a.date = localISO(d); } save(); render(); } }
    else if (t.matches('[data-rem-desktop]')) { if (t.checked) enableDesktop().then(() => render()); else { state.settings.reminders = { ...getRem(), desktop: false }; save(); render(); } }
    else if (t.matches('[data-act-inapp]')) updateActivity({ inApp: t.checked });
    else if (t.matches('[data-act-desktop]')) { if (t.checked) requestActivityDesktop().then((ok) => updateActivity({ desktop: ok })); else updateActivity({ desktop: false }); }
    else if (t.matches('[data-act-sec]')) updateActivity({ sections: { ...getActivityCfg().sections, [t.dataset.actSec]: t.checked } });
    else if (t.matches('[data-exrem-enabled]')) updateExamRem({ enabled: t.checked });
    else if (t.matches('[data-exlead-toggle]')) { const R = getExamRem(); updateExamRem({ customLeads: R.customLeads.map((l) => (l.id === t.dataset.exleadToggle ? { ...l, enabled: t.checked } : l)) }); }
    else if (t.matches('[data-exrem-sound]')) { state.settings.examRem = { ...getExamRem(), sound: t.checked }; save(); }
  });
  $('#pageContent').addEventListener('input', (e) => {
    if (!e.target.matches('[data-snd-volume]')) return;
    const vol = Math.max(0.1, Math.min(1, Number(e.target.value) / 100));
    state.settings.alarm = { ...getAlarmCfg(), volume: vol };
    e.target.parentElement.querySelector('.range-val').textContent = `${Math.round(vol * 100)}%`;
  });
  $('#pageContent').addEventListener('change', (e) => { if (e.target.matches('[data-snd-volume]')) save(); });

  /* =====================================================================
     6. THE SCHEDULER - runs every 15 seconds while UniDesk is open
     ===================================================================== */


  function alertTick() {
    const now = Date.now(), s = state.settings;
    const fired = (s.alertFired = s.alertFired || {});
    let dirty = false;

    // --- A. the student's own alarms ------------------------------------
    for (const alarm of state.alarms || []) {
      const snoozeAt = (s.alarmSnooze || {})[alarm.id];
      if (snoozeAt && now >= snoozeAt) { delete s.alarmSnooze[alarm.id]; ringAlarm(alarm); dirty = true; continue; }
      const due = dueAlarm(alarm, now, fired);
      if (due) {
        fired[due.key] = now; dirty = true;
        if (alarm.date) alarm.enabled = false;                       // one-off alarms switch themselves off after ringing
        ringAlarm(alarm);
      }
    }

    // --- B. automatic exam reminders ------------------------------------
    const R = getExamRem();
    if (R.enabled) {
      const { show, skip } = dueReminders(examPlanNow(R), fired, now);
      for (const item of [...skip, ...show]) { fired[item.key] = now; dirty = true; }   // remember every one: never ring twice
      for (const item of show) fireAlert({ key: item.key, title: item.title, body: item.body, kind: 'exam', ref: item.key });
    }

    if (dirty) {
      // keep the "already shown" list small (newest 400 entries)
      pruneFired(fired);
      save();
      if (page === 'reminders' || page === 'exams') render();
    }
    // keep the live status banner / "Finished ✓" labels current while the Exams page is open (once a minute)
    else if (page === 'exams' && now % 60000 < 15000) render();
  }
  setInterval(alertTick, 15000);
  // --- Android: hand upcoming reminders to the system, so they ring even when the app is closed.
  const LN = window.parent.Capacitor?.Plugins?.LocalNotifications;
  if (LN) {
    let last = '', ready = false, busy = false;
    const idOf = key => { let h = 0; for (const c of key) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h) || 1; };
    const syncAndroid = async () => {
      if (busy) return;
      busy = true;
      try {
        if (!ready) ready = (await LN.requestPermissions()).display === 'granted';
        if (!ready) return;
        const now = Date.now(), list = [];
        const add = (key, at, title, body) => { if (at > now) list.push({ key, at, title, body: body || '' }); };
        for (const a of state.alarms || []) {
          for (let i = 0; i < 8; i++) {
            const day = new Date(now); day.setDate(day.getDate() + i);
            const at = alarmOn(a, day);
            if (at !== null) add(`al:${a.id}:${at}`, at, a.title || a.label || 'UniDesk alarm', '');
          }
          const snooze = (state.settings.alarmSnooze || {})[a.id];
          if (snooze) add(`sn:${a.id}`, snooze, a.title || a.label || 'UniDesk alarm', 'Snoozed');
        }
        const R = getExamRem();
        if (R.enabled) for (const x of examPlanNow(R)) add(x.key, x.at, x.title, x.body);
        cdItems().forEach(it => {
          if (it.src === 'exam' && state.exams.some(x => x.id === it.id && x.source === 'timetable')) return;
          const t = cdTarget(it).getTime();
          for (const k of getRem().leads) if (k in REM_LEADS) add(`${scheduleKey(it)}|${k}`, t - REM_LEADS[k], it.title, k === '0' ? 'Now' : REM_LABEL.find(r => r[0] === k)[1].replace(' before', ' to go'));
        });
        const next = list.sort((a, b) => a.at - b.at).slice(0, 60);
        const sig = JSON.stringify(next);
        if (sig === last) return;
        const { notifications } = await LN.getPending();
        if (notifications.length) await LN.cancel({ notifications });
        if (next.length) await LN.schedule({ notifications: next.map(n => ({ largeIcon: 'unidesk_large', id: idOf(n.key), title: n.title, body: n.body, schedule: { at: new Date(n.at), allowWhileIdle: true } })) });
        last = sig;
      } catch (e) { console.warn('Android reminders', e); }
      finally { busy = false; }
    };
    setTimeout(syncAndroid, 2000);
    setInterval(syncAndroid, 10000);
  }
  setTimeout(() => { syncTimetableExams(); alertTick(); }, 1200);   // also repairs links after restoring a backup

  // ---------- Back / forward history
  let navHist=[],navIdx=-1,navBusy=false;
  function updateNavBtns(){const b=$('#navBack'),f=$('#navForward');if(b)b.disabled=navIdx<=0;if(f)f.disabled=navIdx>=navHist.length-1;}
  function pushNav(){
    window.parent.postMessage({type:'unidesk-page',path:page==='overview'?'/':page==='module'?`/module/${currentModuleId}`:`/${page}`,title:pageTitle()},location.origin);
    if(navBusy)return;
    const cur=navHist[navIdx];
    if(cur&&cur.page===page&&cur.currentModuleId===currentModuleId)return;
    navHist=navHist.slice(0,navIdx+1);navHist.push({page,currentModuleId,moduleTab});navIdx=navHist.length-1;updateNavBtns();
  }
  function goNav(d){
    const i=navIdx+d;if(i<0||i>=navHist.length)return;
    navIdx=i;const s=navHist[i];navBusy=true;freshNav=true;
    page=s.page;currentModuleId=s.currentModuleId;moduleTab=s.moduleTab||'Overview';
    render();closeSidebar();window.scrollTo({top:0});navBusy=false;updateNavBtns();
  }
  $('#navBack').onclick=()=>goNav(-1);$('#navForward').onclick=()=>goNav(1);
  document.addEventListener('keydown',e=>{if(e.altKey&&e.key==='ArrowLeft'){e.preventDefault();goNav(-1);}if(e.altKey&&e.key==='ArrowRight'){e.preventDefault();goNav(1);}});
  document.addEventListener('mouseup',e=>{if(e.button===3){e.preventDefault();goNav(-1);}else if(e.button===4){e.preventDefault();goNav(1);}});

  // ---------- Academic years tree: one delegated handler (always works, even after re-render)
  $('#academicTree').addEventListener('click',e=>{
    const y=e.target.closest('[data-year-toggle]');
    if(y){if(document.body.classList.contains('sb-collapsed')&&window.innerWidth>760){toggleSidebar(false);}const k=y.dataset.yearToggle;openedYears.has(k)?openedYears.delete(k):openedYears.add(k);renderTree();return;}
    const s=e.target.closest('[data-sem-toggle]');
    if(s){const k=s.dataset.semToggle,[yy,ss]=k.split('-').map(Number);openedSemesters.has(k)&&page===`semester-${k}`?openedSemesters.delete(k):openedSemesters.add(k);navigateSemester(yy,ss);return;}
    const m=e.target.closest('[data-open-module]');if(m){navigateModule(m.dataset.openModule);return;}
    const a=e.target.closest('[data-add-module]');if(a){const [yy,ss]=a.dataset.addModule.split('-');openForm('module',null,{year:Number(yy),semester:Number(ss)});}
  });

  // Study planner extension: all new records share the original workspace backup.
  let studyTab='Schedule', scheduleView='Week', studyDate=todayISO(), lessonModule='', lessonYear='', lessonSemester='', profileTab='Overview';
  let timer={phase:'focus',remaining:25*60,running:false,sessionId:null,rounds:0,focus:25,short:5,long:15,deadline:0,lastTick:0,moduleId:''};
  const lessonList=()=>state.lessons||[];
  const taskList=()=>state.studyTasks||[];
  const focusList=()=>state.focusLog||[];
  const completedDates=()=>[...lessonList().flatMap(l=>(l.completions||[]).map(d=>d.slice(0,10))),...focusList().map(l=>l.date),...state.sessions.filter(s=>s.completed).map(s=>s.date)];
  const addDays=(iso,n)=>{const d=new Date(iso+'T12:00:00');d.setDate(d.getDate()+n);return isoOf(d);};
  const studyButton=(text,attr,primary=false)=>`<button class="button ${primary?'button-primary':'button-secondary'}" ${attr}>${text}</button>`;
  const metric=(label,value,foot='')=>`<div class="metric-card"><div class="metric-top">${label}</div><div class="metric-value">${value}</div><div class="metric-foot">${foot}</div></div>`;
  function studyMetrics(){const goals=state.studyGoals||{daily:60,weekly:300,monthly:1200},week=addDays(todayISO(),-(new Date(todayISO()+'T12:00:00').getDay()+6)%7),mins=focusList().filter(l=>l.date>=week).reduce((n,l)=>n+l.seconds/60,0);return `<div class="study-metrics">${metric('FOCUSED THIS WEEK',`${(mins/60).toFixed(1)} <small>h</small>`,`${Math.round(mins)} / ${goals.weekly} minutes`)}${metric('LESSONS COMPLETED',lessonList().filter(l=>lessonStatus(l)==='Completed').length,`${lessonList().reduce((n,l)=>n+(l.completions?.length||0),0)} total completions`)}${metric('TASKS DONE',taskList().filter(t=>t.completed).length,`${taskList().length} total tasks`)}${metric('STUDY STREAK',`${studyStreak(completedDates(),todayISO())} <small>days</small>`,'Consecutive study days')}</div>`;}
  function renderStudyPlanner(){
    const tabs=['Schedule','Lessons','Tasks','Focus','Exams','Analytics','Backlog'];
    return `${renderHeading('YOUR LEARNING WORKSPACE','Study Planner','',studyButton('✦ Smart plan','id="smartPlan"')+studyButton('＋ Study session','data-add="study"',true))}${studyMetrics()}<div class="tabs study-tabs" role="tablist">${tabs.map(t=>`<button class="tab-btn ${studyTab===t?'active':''}" role="tab" aria-selected="${studyTab===t}" data-study-tab="${t}">${t}</button>`).join('')}</div>${studyTab==='Schedule'?renderStudySchedule():studyTab==='Lessons'?renderLessons():studyTab==='Tasks'?renderStudyTasks():studyTab==='Focus'?renderFocus():studyTab==='Exams'?renderRevisionExams():studyTab==='Analytics'?renderStudyAnalytics():renderBacklog()}`;
  }
  function sessionRow(s){return `<div class="study-session ${s.completed?'completed':''}"><div class="session-time">${esc(s.startTime||'Any time')}${s.endTime?` – ${esc(s.endTime)}`:''}</div><strong>${esc(s.title)}</strong><small>${esc(moduleName(s.moduleId))}</small>${s.location?`<small>⌖ ${esc(s.location)}</small>`:''}${s.notes?`<p>${esc(s.notes)}</p>`:''}<div class="session-actions"><button class="icon-btn" data-toggle-session="${s.id}" title="${s.completed?'Mark planned':'Mark complete'}" aria-label="${s.completed?'Mark planned':'Mark complete'}">${s.completed?'↶':'✓'}</button><button class="icon-btn" data-edit-session="${s.id}" title="Edit session" aria-label="Edit session">✎</button><button class="icon-btn" data-delete="session:${s.id}" title="Delete session" aria-label="Delete session">×</button></div></div>`;}
  function renderStudySchedule(){const day=new Date(studyDate+'T12:00:00'),start=addDays(studyDate,-(day.getDay()+6)%7),days=Array.from({length:scheduleView==='Week'?7:1},(_,i)=>scheduleView==='Week'?addDays(start,i):studyDate);return `<div class="study-toolbar"><div class="schedule-nav"><button class="icon-btn" data-study-prev aria-label="Previous ${scheduleView.toLowerCase()}">‹</button><strong>${fmtDate(scheduleView==='Week'?start:studyDate,{day:'numeric',month:'long',year:'numeric'})}</strong><button class="icon-btn" data-study-next aria-label="Next ${scheduleView.toLowerCase()}">›</button>${studyButton('Today','data-study-today')}</div><div class="seg">${['Day','Week'].map(v=>`<button class="${scheduleView===v?'on':''}" data-schedule-view="${v}">${v}</button>`).join('')}</div></div><div class="study-schedule ${scheduleView==='Day'?'day-view':''}">${days.map(date=>{const sessions=state.sessions.filter(s=>s.date===date).sort((a,b)=>(a.startTime||'').localeCompare(b.startTime||''));return `<section class="schedule-day"><div class="schedule-day-head ${date===todayISO()?'today':''}"><small>${fmtDate(date,{weekday:'short'})}</small><strong>${new Date(date+'T12:00:00').getDate()}</strong><span>${sessions.length} sessions</span></div><div class="schedule-day-body">${sessions.map(sessionRow).join('')}${!sessions.length?'<div class="schedule-empty">—</div>':''}<button class="schedule-add" data-study-date-add="${date}" aria-label="Add session on ${date}">＋</button></div></section>`;}).join('')}</div>`;}
  function visibleLessons(){const mods=activeModules().filter(m=>(!lessonYear||m.year===Number(lessonYear))&&(!lessonSemester||m.semester===Number(lessonSemester)));return lessonList().filter(l=>mods.some(m=>m.id===l.moduleId)&&(!lessonModule||l.moduleId===lessonModule));}
  function renderLessons(tracker=false){
    const mods=activeModules().filter(m=>(!lessonYear||m.year===Number(lessonYear))&&(!lessonSemester||m.semester===Number(lessonSemester))),list=visibleLessons();
    return `<div class="study-toolbar"><div class="lesson-filters"><select aria-label="Filter by year, semester or module" id="lessonScope">${moduleOptions(activeModules(),lessonModule||(lessonSemester&&lessonYear?`sem:${lessonYear}:${lessonSemester}`:lessonYear?`year:${lessonYear}`:''),{first:[['','All modules']],scopes:true})}</select></div><div class="lesson-toolbar-actions">${studyButton('Clear completed',`id="clearCompletedLessons" ${list.some(l=>lessonStatus(l)==='Completed')?'':'disabled'}`)}${studyButton('＋ Add lesson','data-add="lesson"',true)}</div></div>${tracker?renderStudyAnalytics():''}<div class="lesson-list">${list.length?list.map(l=>{
      const m=moduleById(l.moduleId),count=l.completions?.length||0,status=lessonStatus(l),done=status==='Completed';
      return `<article class="lesson-row"><div class="lesson-check ${done?'done':''}">${done?'✓':status==='In Progress'?'◐':'○'}</div><div class="lesson-main"><strong>${esc(l.title)}</strong><small>${esc(m?.name||'Module')} · Year ${m?.year||'—'} · Semester ${m?.semester||'—'}</small>${l.notes?`<p>${esc(l.notes)}</p>`:''}${l.revisionDate?`<small>Next revision · ${fmtDate(l.revisionDate)}</small>`:''}</div>${count?`<span class="lesson-count">x${count} done</span>`:''}<div class="lesson-actions"><select class="lesson-status" data-lesson-status="${l.id}" aria-label="Status for ${esc(l.title)}">${['Not Started','In Progress','Completed'].map(value=>`<option value="${value}" ${status===value?'selected':''}>${value}</option>`).join('')}</select>${studyButton(done?'✓ Complete again':'✓ Complete',`data-complete-lesson="${l.id}"`,true)}<button class="icon-btn" data-reset-lesson="${l.id}" title="Reset to Not Started" aria-label="Reset ${esc(l.title)} to Not Started">↺</button><button class="icon-btn" data-revise-lesson="${l.id}" title="Schedule revision" aria-label="Schedule revision">↻</button><button class="icon-btn" data-edit-lesson="${l.id}" title="Edit lesson" aria-label="Edit lesson">✎</button></div></article>`;
    }).join(''):emptyState('No lessons yet','',studyButton('＋ Add your first lesson','data-add="lesson"'))}</div>`;
  }
  let todoFilter='To do',todoCategory='',todoDraft={title:'',moduleId:'',kind:'Revision',priority:'Medium',deadline:''};
  function todoRow(t,today){
    const key=`${t.type}:${t.id}`,late=isOverdue(t,today),title=esc(t.title);
    const due=t.due?` · <span class="${late?'todo-late':''}">${late?'Overdue':t.due===today?'Due today':'Due'}${t.due===today?'':` ${fmtDate(t.due)}`}</span>`:'';
    return `<article class="lesson-row todo-row"><button class="lesson-check ${t.done?'done':''}" data-todo-toggle="${key}" aria-pressed="${t.done}" aria-label="${t.done?'Reopen':'Complete'} ${title}">${t.done?'✓':'○'}</button><div class="lesson-main"><strong class="${t.done?'struck':''}">${title}</strong><small>${t.moduleId?`${esc(moduleName(t.moduleId))} · `:''}${esc(t.category)}${due}</small>${t.notes?`<p>${esc(t.notes)}</p>`:''}</div><span class="status-pill ${t.priority==='High'?'red':t.priority==='Medium'?'orange':'gray'}">${esc(t.priority)}</span><button class="icon-btn" data-todo-edit="${key}" title="Edit ${t.type}" aria-label="Edit ${title}">✎</button>${t.type==='task'?`<button class="icon-btn" data-delete="studyTask:${t.id}" title="Delete task" aria-label="Delete ${title}">×</button>`:''}</article>`;
  }
  function renderStudyTasks(){
    const today=todayISO(),all=todoItems(taskList(),state.assignments),cats=[...new Set([...CATEGORIES.map(c=>c[0]),...all.map(t=>t.category)])];
    const scope=scoped('tasks',todoCategory?all.filter(t=>t.category===todoCategory):all),p=todoProgress(scope),late=filterTodos(scope,'Overdue',today).length,list=sortTodos(filterTodos(scope,todoFilter,today)),d=todoDraft;
    const options=(rows,current)=>rows.map(([v,l])=>`<option value="${esc(v)}" ${current===v?'selected':''}>${esc(l)}</option>`).join('');
    return `<div class="study-toolbar"><h2>To-Do list</h2>${studyButton('＋ Detailed task','data-add="studyTask"')}</div>
    <form class="todo-add" id="todoAdd" autocomplete="off"><input name="title" class="todo-title" maxlength="160" placeholder="What do you need to do?" aria-label="New task" value="${esc(d.title)}" required><select name="moduleId" aria-label="Subject">${moduleOptions(activeModules(),d.moduleId,{first:[['','No subject']]})}</select><select name="kind" aria-label="Category">${options(CATEGORIES,d.kind)}</select><select name="priority" aria-label="Priority">${options([['Low','Low'],['Medium','Medium'],['High','High']],d.priority)}</select><input type="date" name="deadline" aria-label="Due date" value="${esc(d.deadline)}">${studyButton('＋ Add','type="submit"',true)}</form>
    <div class="todo-progress"><div><strong>${p.done} of ${p.total} done</strong><span>${p.percent}%${late?` · <b class="todo-late">${late} overdue</b>`:''}</span></div><div class="goal-bar" role="progressbar" aria-label="To-Do progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.percent}"><span style="--w:${p.percent}%"></span></div></div>
    <div class="todo-filters"><div class="seg">${FILTERS.map(f=>`<button type="button" class="${todoFilter===f?'on':''}" data-todo-filter="${f}">${f} <small>${filterTodos(scope,f,today).length}</small></button>`).join('')}</div>${scopeSelect('tasks')}<select id="todoCategory" aria-label="Filter by category">${options([['','All categories'],...cats.map(c=>[c,c])],todoCategory)}</select></div>
    <div class="lesson-list">${list.length?list.map(t=>todoRow(t,today)).join(''):emptyState(all.length?'Nothing here':'All clear',all.length?'No tasks match this filter.':'')}</div>`;
  }
  function bindTodos(){
    const form=$('#todoAdd');
    if(form){
      form.oninput=()=>{todoDraft=Object.fromEntries(new FormData(form));};
      form.onsubmit=e=>{e.preventDefault();const f=Object.fromEntries(new FormData(form)),title=f.title.trim();if(!title){toast('Type a task first.','error');return;}state.studyTasks=taskList();const id=uid();state.studyTasks.push({...f,id,title,completed:false,notes:'',createdAt:new Date().toISOString()});todoDraft={...f,title:'',deadline:''};if(todoCategory&&todoCategory!==f.kind)todoCategory='';if(todoFilter!=='All')todoFilter='To do';save();render();$('#todoAdd .todo-title')?.focus({preventScroll:true});notifyActivity('planner','Study task added',actClip(title),{key:'task-add:'+id});};
    }
    $$('[data-todo-filter]').forEach(b=>b.onclick=()=>{todoFilter=b.dataset.todoFilter;render();});
    if($('#todoCategory'))$('#todoCategory').onchange=e=>{todoCategory=e.target.value;render();};
    $$('[data-todo-toggle]').forEach(b=>b.onclick=()=>{
      const [type,id]=b.dataset.todoToggle.split(':');
      if(type==='task'){const t=taskList().find(t=>t.id===id);if(!t)return;t.completed=!t.completed;save();render();if(t.completed)notifyActivity('planner','Study task completed',actClip(t.title),{key:'task-done:'+id});return;}
      const i=state.assignments.findIndex(a=>a.id===id);if(i<0)return;const next=toggleAssignment(state.assignments[i]);state.assignments[i]=next;save();render();toast(next.status==='Completed'?'Assignment marked as done':`Assignment back to ${next.status}`);
    });
    $$('[data-todo-edit]').forEach(b=>b.onclick=()=>{const [type,id]=b.dataset.todoEdit.split(':');openForm(type==='task'?'studyTask':'assignment',id);});
  }
  function renderFocus(){return `<div class="focus-layout"><section class="focus-tool"><div class="seg">${[['focus','Focus'],['short','Short break'],['long','Long break']].map(([p,l])=>`<button class="${timer.phase===p?'on':''}" data-focus-phase="${p}">${l}</button>`).join('')}</div><div class="focus-clock" id="focusClock" role="timer">${timerText()}</div><span class="focus-caption">Session ${timer.rounds+1} · ${timer.phase==='focus'?'Focused study':timer.phase==='short'?'Short break':'Long break'}</span><select id="focusModule" aria-label="Focus module">${moduleOptions(activeModules(),timer.moduleId,{first:[['','General study']]})}</select><div class="focus-actions">${studyButton(timer.running?'Ⅱ Pause':'▶ Start','id="focusStart"',true)}<button class="icon-btn" id="focusReset" title="Reset timer" aria-label="Reset timer">↺</button>${studyButton('Finish session','id="focusFinish"')}</div></section><section class="focus-settings"><h2>Timer settings</h2><form id="focusSettings"><div class="form-grid">${[['focus','Focus minutes'],['short','Short break minutes'],['long','Long break minutes']].map(([p,l])=>`<div class="form-field"><label for="timer-${p}">${l}</label><input id="timer-${p}" type="number" name="${p}" value="${timer[p]}" min="1" max="180" required></div>`).join('')}</div>${studyButton('Save durations','type="submit"')}</form><h3>Today’s focus</h3><div class="focus-total">${Math.floor(focusList().filter(l=>l.date===todayISO()).reduce((n,l)=>n+l.seconds,0)/60)} <small>minutes</small></div><p>${focusList().filter(l=>l.date===todayISO()).length} focus sessions</p></section></div>`;}
  const timerText=()=>`${String(Math.floor(timer.remaining/60)).padStart(2,'0')}:${String(Math.floor(timer.remaining%60)).padStart(2,'0')}`;
  function recordFocus(seconds){if(seconds<=0)return;state.focusLog=focusList();const previous=state.focusLog.find(l=>l.sessionId===timer.sessionId&&l.date===todayISO()&&l.moduleId===timer.moduleId);if(previous)previous.seconds+=seconds;else state.focusLog.push({id:uid(),sessionId:timer.sessionId,date:todayISO(),seconds,moduleId:timer.moduleId});save();}
  function settleTimer(){if(!timer.running)return;const now=Date.now(),elapsed=Math.min(timer.remaining,Math.max(0,(now-timer.lastTick)/1000));if(timer.phase==='focus')recordFocus(elapsed);timer.remaining=Math.max(0,(timer.deadline-now)/1000);timer.lastTick=now;}

  // ---- focus timer / break finished: alarm sound + ring window + desktop notification
  function startTimerNow(phase){
    if(timer.running)return;
    if(phase&&timer.phase!==phase){timer.phase=phase;timer.remaining=timer[phase]*60;}
    timer.sessionId=timer.sessionId||uid();timer.deadline=Date.now()+timer.remaining*1000;timer.lastTick=Date.now();timer.running=true;render();
  }
  function timerAlert(endedPhase){
    const next=timer.phase,names={focus:'Focus session',short:'Short break',long:'Long break'};
    const title=endedPhase==='focus'?'Focus session complete':`${names[endedPhase]||'Break'} is over`;
    const body=endedPhase==='focus'?`Great work! Time for a ${next==='long'?'long':'short'} break (${timer[next]} min).`:`Time to get back to focus (${timer.focus} min).`;
    try{logAlert({title,body,kind:'timer'});save();}catch(e){console.warn(e);}
    try{osNotify(title,body,'focus-timer',true);}catch(e){console.warn(e);}
    $$('.alarm-ring[data-alarm="focus-timer"]').forEach(n=>n._stop?.());
    const el=document.createElement('div');el.className='alarm-ring';el.dataset.alarm='focus-timer';el.setAttribute('role','alertdialog');el.setAttribute('aria-label',title);
    const nextLabel=next==='focus'?'Start focus':next==='long'?'Start long break':'Start short break';
    el.innerHTML=`<div class="alarm-card"><div class="alarm-bell">${svgi('timer',34)}</div><small>${new Date().toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})}</small><h2>${esc(title)}</h2><p>${esc(body)}</p><div class="alarm-actions"><button class="button button-secondary" data-ring-dismiss>Dismiss</button><button class="button button-primary" data-ring-next="${next}">${nextLabel}</button></div></div>`;
    document.body.append(el);
    const sound=startAlarmSound({audio:{mode:'dismiss'}});el._stop=()=>{sound.stop();el.remove();};setTimeout(()=>sound.stop(),60000);
    try{updateBell();}catch(e){}
  }
  document.addEventListener('click',e=>{const b=e.target.closest('[data-ring-next]');if(!b)return;const ring=b.closest('.alarm-ring');ring?._stop?.();ring?.remove();stopAllSounds();startTimerNow(b.dataset.ringNext);});
  function finishFocus(auto){const endedPhase=timer.phase;settleTimer();timer.running=false;if(timer.phase==='focus'){timer.rounds++;timer.sessionId=null;const next=timerPhase(timer.rounds,timer.focus,timer.short,timer.long);timer.phase=next.phase;timer.remaining=next.minutes*60;}else{timer.phase='focus';timer.remaining=timer.focus*60;}render();toast(timer.phase==='focus'?'Ready for your next focus session':timer.phase==='long'?'Time for a long break':'Time for a short break');if(auto===true)timerAlert(endedPhase);}
  setInterval(()=>{if(!timer.running)return;const now=Date.now();timer.remaining=Math.max(0,(timer.deadline-now)/1000);const clock=$('#focusClock');if(clock)clock.textContent=timerText();if(timer.remaining===0){if(timer.phase==='focus')recordFocus(Math.max(0,(timer.deadline-timer.lastTick)/1000));timer.lastTick=now;timer.running=false;finishFocus(true);}else if(now-timer.lastTick>=15000){if(timer.phase==='focus')recordFocus((now-timer.lastTick)/1000);timer.lastTick=now;}},1000);
  function renderRevisionExams(){const exams=[...state.exams].filter(e=>e.date).sort((a,b)=>a.date.localeCompare(b.date));return `<div class="study-toolbar"><h2>Exam preparation</h2>${studyButton('＋ Add exam','data-add="exam"',true)}</div>${exams.length?exams.map(e=>{const topics=lessonList().filter(l=>l.moduleId===e.moduleId),revised=topics.filter(l=>l.examRevisions?.includes(e.id)).length,days=Math.ceil((new Date(e.date+'T00:00:00')-new Date(todayISO()+'T00:00:00'))/864e5);return `<section class="exam-prep"><div class="study-toolbar"><div><h2>${esc(e.name)}</h2><small>${esc(moduleName(e.moduleId))} · ${fmtDate(e.date)}</small></div><strong class="exam-days">${days>=0?`${days} days left`:'Exam passed'}</strong>${studyButton('Open exam',`data-study-open-exam="${e.id}"`)}</div><div class="goal-bar"><span style="--w:${topics.length?revised/topics.length*100:0}%"></span></div><p>${revised} / ${topics.length} topics revised</p>${topics.map(l=>`<label class="revision-topic"><input type="checkbox" data-exam-topic="${e.id}:${l.id}" ${l.examRevisions?.includes(e.id)?'checked':''}><span>${esc(l.title)}</span></label>`).join('')||'<p class="p-hint">No topics added for this module.</p>'}${studyButton('＋ Add topic',`data-exam-add-topic="${e.moduleId}"`)}</section>`;}).join(''):emptyState('No exams scheduled','',studyButton('＋ Add exam','data-add="exam"'))}`;}
  function renderStudyAnalytics(){const goals=state.studyGoals||{daily:60,weekly:300,monthly:1200},logs=focusList(),today=todayISO(),days=Array.from({length:7},(_,i)=>addDays(today,-6+i)),values=days.map(d=>logs.filter(l=>l.date===d).reduce((n,l)=>n+l.seconds/60,0)),max=Math.max(1,...values),byModule=activeModules().map(m=>({m,lessons:lessonList().filter(l=>l.moduleId===m.id),minutes:logs.filter(l=>l.moduleId===m.id).reduce((n,l)=>n+l.seconds/60,0)})).filter(x=>x.lessons.length||x.minutes);const productive=values.some(v=>v>0)?fmtDate(days[values.indexOf(Math.max(...values))],{weekday:'long'}):'—';return `<div class="analytics-grid"><section class="analytics-section"><div class="study-toolbar"><h2>Focus this week</h2><span class="tag">Minutes</span></div><div class="study-chart" role="img" aria-label="Daily focused study minutes">${days.map((d,i)=>`<div><strong>${Math.round(values[i])}</strong><div class="study-chart-track"><i style="--bar:${Math.max(2,values[i]/max*100)}%"></i></div><small>${fmtDate(d,{weekday:'short'})}</small></div>`).join('')}</div><p class="p-hint">Most productive day · ${productive}</p></section><section class="analytics-section"><div class="study-toolbar"><h2>Study goals</h2>${studyButton('Edit goals','id="editStudyGoals"')}</div>${[['daily','Today',logs.filter(l=>l.date===today)],['weekly','This week',logs.filter(l=>l.date>=addDays(today,-(new Date(today+'T12:00:00').getDay()+6)%7))],['monthly','This month',logs.filter(l=>l.date.slice(0,7)===today.slice(0,7))]].map(([key,label,list])=>{const mins=list.reduce((n,l)=>n+l.seconds/60,0),target=Number(goals[key]);return `<div class="study-goal"><div><strong>${label}</strong><span>${Math.round(mins)} / ${target} min</span></div><div class="goal-bar"><span style="--w:${Math.min(100,mins/target*100)}%"></span></div></div>`;}).join('')}</section><section class="analytics-section wide"><h2>Subject progress</h2>${byModule.length?byModule.map(({m,lessons,minutes})=>{const done=lessons.filter(l=>lessonStatus(l)==='Completed').length,count=lessons.reduce((n,l)=>n+(l.completions?.length||0),0);return `<div class="subject-progress"><strong>${esc(m.name)}</strong><small>Year ${m.year} · Semester ${m.semester} · ${done}/${lessons.length} lessons · ${count} completions · ${Math.round(minutes)} focused min</small><div class="goal-bar"><span style="--w:${lessons.length?done/lessons.length*100:0}%"></span></div></div>`;}).join(''):'<p class="p-hint">No study activity yet.</p>'}</section></div>`;}
  function renderBacklog(){const list=lessonList().filter(l=>lessonStatus(l)!=='Completed');return `<div class="study-toolbar"><h2>Backlog</h2>${studyButton('✦ Schedule backlog','id="smartPlan"',true)}</div>${list.map(l=>`<div class="lesson-row"><div class="lesson-main"><strong>${esc(l.title)}</strong><small>${esc(moduleName(l.moduleId))}</small></div>${studyButton('Schedule',`data-revise-lesson="${l.id}"`)}</div>`).join('')||'<p class="p-hint">No unfinished lessons.</p>'}${renderStudyTasks()}`;}
  function openSmartPlan(){const end=addDays(todayISO(),13);showModal(`<div class="modal wide" role="dialog" aria-modal="true"><div class="modal-head"><h2>Smart study plan</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><form id="smartPlanForm"><div class="modal-body"><div class="form-grid"><div class="form-field"><label>Start date</label><input type="date" name="start" value="${todayISO()}" required></div><div class="form-field"><label>End date</label><input type="date" name="end" value="${end}" required></div><div class="form-field"><label>Sessions per day</label><input type="number" name="capacity" min="1" max="8" value="2" required></div><div class="form-field"><label>First session starts</label><input type="time" name="startTime" value="17:00" required></div><div class="form-field"><label>Session minutes</label><input type="number" name="minutes" min="10" max="180" value="25" required></div></div><h3>Available days</h3><div class="available-days">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d,i)=>`<label><input type="checkbox" name="weekday" value="${i}" ${i>0&&i<6?'checked':''}>${d}</label>`).join('')}</div></div><div class="modal-foot">${studyButton('Cancel','type="button" data-close-modal')}${studyButton('Generate plan','type="submit"',true)}</div></form></div>`);$$('[data-close-modal]').forEach(b=>b.onclick=closeModal);$('#smartPlanForm').onsubmit=e=>{e.preventDefault();const f=new FormData(e.currentTarget),start=f.get('start'),end=f.get('end'),weekdays=f.getAll('weekday').map(Number),capacity=Number(f.get('capacity')),minutes=Number(f.get('minutes')),time=f.get('startTime');if(end<start||!weekdays.length){toast('Choose a valid date range and at least one day.','error');return;}const items=[...lessonList().filter(l=>lessonStatus(l)!=='Completed'&&!state.sessions.some(s=>s.lessonId===l.id&&!s.completed)).map(l=>({id:l.id,title:l.title,moduleId:l.moduleId,lessonId:l.id})),...taskList().filter(t=>!t.completed&&!state.sessions.some(s=>s.taskId===t.id&&!s.completed)).map(t=>({id:t.id,title:t.title,moduleId:t.moduleId,taskId:t.id}))],plan=smartDistribute(items,start,end,weekdays,capacity,state.sessions);const base=Number(time.slice(0,2))*60+Number(time.slice(3));const hhmm=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;let added=0;for(const p of plan.scheduled){let st=base+p.slot*(minutes+5);while(st+minutes<=1440&&state.sessions.some(s=>s.date===p.date&&s.startTime&&hhmm(st)<(s.endTime||hhmm(Number(s.startTime.slice(0,2))*60+Number(s.startTime.slice(3))+(Number(s.duration)||1)*60))&&hhmm(st+minutes)>s.startTime))st+=minutes+5;if(st+minutes>1440)continue;state.sessions.push({...p,id:uid(),type:'Study',completed:false,date:p.date,startTime:hhmm(st),endTime:hhmm(st+minutes),duration:minutes/60,notes:'',createdAt:new Date().toISOString()});added++;}save();closeModal();studyTab='Schedule';if(plan.scheduled[0])studyDate=plan.scheduled[0].date;render();notifyActivity('planner',`${added} study session${added===1?'':'s'} scheduled`,`${items.length-added} remain in backlog`,{key:'smart-plan'});};}
  function openGoals(){const g=state.studyGoals||{daily:60,weekly:300,monthly:1200};showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>Study goals</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><form id="studyGoalsForm"><div class="modal-body form-grid">${[['daily','Daily minutes'],['weekly','Weekly minutes'],['monthly','Monthly minutes']].map(([k,l])=>`<div class="form-field"><label>${l}</label><input name="${k}" type="number" min="1" value="${g[k]}" required></div>`).join('')}</div><div class="modal-foot">${studyButton('Save goals','type="submit"',true)}</div></form></div>`);$('[data-close-modal]').onclick=closeModal;$('#studyGoalsForm').onsubmit=e=>{e.preventDefault();const f=new FormData(e.currentTarget);state.studyGoals={daily:Number(f.get('daily')),weekly:Number(f.get('weekly')),monthly:Number(f.get('monthly'))};save();closeModal();render();};}
  function bindStudy(){
    $$('[data-study-tab]').forEach(b=>b.onclick=()=>{studyTab=b.dataset.studyTab;render();});
    $$('[data-profile-tab]').forEach(b=>b.onclick=()=>{profileTab=b.dataset.profileTab;render();});
    if($('#smartPlan'))$('#smartPlan').onclick=openSmartPlan;if($('#editStudyGoals'))$('#editStudyGoals').onclick=openGoals;
    $$('[data-schedule-view]').forEach(b=>b.onclick=()=>{scheduleView=b.dataset.scheduleView;render();});
    if($('[data-study-prev]'))$('[data-study-prev]').onclick=()=>{studyDate=addDays(studyDate,scheduleView==='Week'?-7:-1);render();};
    if($('[data-study-next]'))$('[data-study-next]').onclick=()=>{studyDate=addDays(studyDate,scheduleView==='Week'?7:1);render();};
    if($('[data-study-today]'))$('[data-study-today]').onclick=()=>{studyDate=todayISO();render();};
    $$('[data-study-date-add]').forEach(b=>b.onclick=()=>openForm('study',null,{date:b.dataset.studyDateAdd}));
    if($('#lessonScope'))$('#lessonScope').onchange=e=>{const v=e.target.value,[,y,sm]=v.split(':');lessonModule=isScope(v)?'':v;lessonYear=isScope(v)?y:'';lessonSemester=isScope(v)?sm||'':'';render();};
    $$('[data-complete-lesson]').forEach(b=>b.onclick=()=>{const i=lessonList().findIndex(l=>l.id===b.dataset.completeLesson);if(i<0)return;state.lessons[i]=completeLesson(state.lessons[i],new Date().toISOString());save();render();toast(`Lesson completed · x${state.lessons[i].completions.length} done`);});
    $$('[data-lesson-status]').forEach(select=>select.onchange=()=>{const i=lessonList().findIndex(l=>l.id===select.dataset.lessonStatus);if(i<0)return;state.lessons[i]=setLessonStatus(state.lessons[i],select.value,new Date().toISOString());save();render();});
    $$('[data-reset-lesson]').forEach(b=>b.onclick=()=>{const i=lessonList().findIndex(l=>l.id===b.dataset.resetLesson);if(i<0)return;state.lessons[i]=resetLesson(state.lessons[i]);save();render();toast('Lesson reset to Not Started');});
    if($('#clearCompletedLessons'))$('#clearCompletedLessons').onclick=()=>{
      const ids=visibleLessons().filter(l=>lessonStatus(l)==='Completed').map(l=>l.id);if(!ids.length)return;
      showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>Clear completed lessons?</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><div class="modal-body"><p>Reset ${ids.length} completed lesson${ids.length===1?'':'s'} in the current list to Not Started? Your lessons and completion history will be kept.</p></div><div class="modal-foot">${studyButton('Cancel','data-close-modal')}${studyButton('Clear completed','id="confirmClearCompleted"',true)}</div></div>`);
      $$('[data-close-modal]').forEach(b=>b.onclick=closeModal);$('#confirmClearCompleted').onclick=()=>{state.lessons=clearCompletedLessons(lessonList(),ids);save();closeModal();render();toast('Completed lessons reset to Not Started');};
    };
    $$('[data-edit-lesson]').forEach(b=>b.onclick=()=>openForm('lesson',b.dataset.editLesson));
    $$('[data-revise-lesson]').forEach(b=>b.onclick=()=>{const l=lessonList().find(l=>l.id===b.dataset.reviseLesson);if(l)openForm('study',null,{title:`Revise: ${l.title}`,moduleId:l.moduleId,lessonId:l.id,date:addDays(todayISO(),3),duration:25/60});});
    bindTodos();
    $$('[data-exam-add-topic]').forEach(b=>b.onclick=()=>openForm('lesson',null,{moduleId:b.dataset.examAddTopic}));
    $$('[data-study-open-exam]').forEach(b=>b.onclick=()=>{setPage('exams');openForm('exam',b.dataset.studyOpenExam);});
    $$('[data-exam-topic]').forEach(b=>b.onchange=()=>{const [examId,id]=b.dataset.examTopic.split(':'),l=lessonList().find(l=>l.id===id);if(l){l.examRevisions=(l.examRevisions||[]).filter(e=>e!==examId);if(b.checked)l.examRevisions.push(examId);save();}});
    $$('[data-cd-go]').forEach(b=>b.onclick=()=>{const [kind,id]=b.dataset.cdGo.split(':');const c=kind==='countdown'?state.countdowns.find(c=>c.id===id):null;if(c?.targetId){const [k,target]=c.targetId.split(':');if(k==='studyTask'){setPage('planner');studyTab='Tasks';render();openForm('studyTask',target);}else{setPage(k==='assignment'?'assignments':k==='exam'?'exams':k==='event'?'calendar':'planner');openForm(k,target);}return;}if(kind==='countdown'&&c?.moduleId){navigateModule(c.moduleId);moduleTab='Countdowns';render();openForm('countdown',id);}else{if(kind==='studyTask'||kind==='study'){studyTab=kind==='studyTask'?'Tasks':'Schedule';setPage('planner');}else setPage(kind==='assignment'?'assignments':kind==='exam'?'exams':'calendar');openForm(kind,id);}});
    if($('#focusModule'))$('#focusModule').onchange=e=>{settleTimer();timer.moduleId=e.target.value;};
    if($('#focusStart'))$('#focusStart').onclick=()=>{if(timer.running){settleTimer();timer.running=false;}else{timer.sessionId=timer.sessionId||uid();timer.deadline=Date.now()+timer.remaining*1000;timer.lastTick=Date.now();timer.running=true;}render();};
    if($('#focusReset'))$('#focusReset').onclick=()=>{settleTimer();timer.running=false;timer.sessionId=null;timer.remaining=timer[timer.phase]*60;render();};
    if($('#focusFinish'))$('#focusFinish').onclick=finishFocus;
    $$('[data-focus-phase]').forEach(b=>b.onclick=()=>{settleTimer();timer.running=false;timer.phase=b.dataset.focusPhase;timer.remaining=timer[timer.phase]*60;render();});
    if($('#focusSettings'))$('#focusSettings').onsubmit=e=>{e.preventDefault();settleTimer();timer.running=false;const f=new FormData(e.currentTarget);for(const k of ['focus','short','long'])timer[k]=Number(f.get(k));timer.remaining=timer[timer.phase]*60;state.timerSettings={focus:timer.focus,short:timer.short,long:timer.long};save();render();toast('Timer durations saved');};
  }
  formSpecs.lesson={title:'Lesson',collection:'lessons',fields:[['title','Lesson / topic title','text',true],['moduleId','Module (year & semester)','module',true],['notes','Quick notes','textarea',false],['revisionDate','Next revision date','date',false]]};
  formSpecs.studyTask={title:'Study task',collection:'studyTasks',fields:[['title','Task title','text',true],['moduleId','Subject','module',false],['kind','Category','select',true,CATEGORIES],['priority','Priority','select',true,[['Low','Low'],['Medium','Medium'],['High','High']]],['deadline','Due date','date',false],['completed','Completed','checkbox',false],['notes','Quick notes','textarea',false]]};
  formSpecs.study.fields.splice(5,0,['endTime','End time','time',false],['location','Study location','text',false]);
  formSpecs.countdown.fields.push(['targetId','Open linked item','select',false,[['','Countdown details'],...state.assignments.map(a=>[`assignment:${a.id}`,`Assignment: ${a.title}`]),...state.exams.map(e=>[`exam:${e.id}`,`Exam: ${e.name}`]),...state.events.map(e=>[`event:${e.id}`,`Event: ${e.title}`]),...taskList().map(t=>[`studyTask:${t.id}`,`Task: ${t.title}`]),...state.sessions.map(s=>[`study:${s.id}`,`Session: ${s.title}`])]]);
  const storedTimer=state.timerSettings;if(storedTimer){Object.assign(timer,storedTimer);timer.remaining=timer.focus*60;}
  document.addEventListener('click',e=>{if(e.target.closest('[data-cloud-login]'))window.parent.postMessage({type:'unidesk-auth'},location.origin);});
  const bridgePending=new Map();let cloudUser=null;
  const cloudRequest=(operation,id,blob)=>new Promise((resolve,reject)=>{const requestId=uid();bridgePending.set(requestId,{resolve,reject});window.parent.postMessage({type:'unidesk-file',requestId,operation,id,blob},location.origin);setTimeout(()=>{if(bridgePending.has(requestId)){bridgePending.delete(requestId);reject(new Error('Cloud file request timed out'));}},30000);});
  const localPut=putBlob,localGet=getBlob,localDelete=deleteBlob;
  putBlob=async(id,file)=>cloudUser?cloudRequest('put',id,file):localPut(id,file);
  getBlob=async(id)=>cloudUser?cloudRequest('get',id):localGet(id);
  deleteBlob=async(id)=>undoHoldBlob(id)?undefined:cloudUser?cloudRequest('delete',id):localDelete(id);  // files a step may still need are kept for Undo
  window.addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==window.parent)return;const msg=e.data;if(msg?.type==='unidesk-request-ready'){window.parent.postMessage({type:'unidesk-ready',data:state},location.origin);return;}if(msg?.type==='unidesk-file-result'){const p=bridgePending.get(msg.requestId);if(p){bridgePending.delete(msg.requestId);msg.error?p.reject(new Error(msg.error)):p.resolve(msg.blob);}return;}if(msg?.type==='unidesk-cloud'){timer.running=false;timer.sessionId=null;cloudUser=msg.userId;if(msg.data){state={...initialState(),...msg.data};if(state.timerSettings){Object.assign(timer,state.timerSettings);timer.remaining=timer.focus*60;}applyAppearance();loadBgImage();applySidebar();render();if(msg.initialize)save();}else if(cloudUser){save();}const status=$('#cloudStatus');if(status)status.textContent=cloudUser?'CLOUD':'LOCAL';const btn=$('[data-cloud-login]');if(btn)btn.textContent=cloudUser?'Account & sync':'Sign in to sync';}if(msg?.type==='unidesk-cloud-status'){const status=$('#cloudStatus');if(status)status.textContent=msg.status;if(msg.error)toast(msg.error,'error');}if(msg?.type==='unidesk-navigate'){const path=msg.path.replace(/^\//,'');if(path.startsWith('module/'))navigateModule(path.slice(7));else setPage(path||'overview');}});
  window.parent.postMessage({type:'unidesk-ready',data:state},location.origin);

  // Ensure the first app render reflects the persisted theme.
  applyAppearance();loadBgImage();applySidebar();setTimeout(()=>{checkReminders();updateBell();},400);setInterval(updateBell,30000);
  if(['assignments','calendar','timetable','planner','notes'].includes(state.settings.startPage))page=state.settings.startPage;
  restoreWorkspaceView();
  window.addEventListener('beforeunload',()=>{captureWorkspace();save();});
  const requested=new URLSearchParams(location.search).get('page');if(requested){if(requested.startsWith('module/')){page='module';currentModuleId=requested.slice(7);}else page=requested;}
  undoInit();
  render();
  // First run only: a brand-new install asks for name, degree and university (skippable). Existing users never see it.
  function maybeWelcome(){
    if(!state.welcomePending)return;
    if(state.modules.length||state.profile.name!=='Student'){delete state.welcomePending;save();return;}
    const done=()=>{delete state.welcomePending;save();};
    showModal(`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>Welcome to UniDesk 👋</h2><button class="icon-btn" data-close-modal aria-label="Close">×</button></div><form id="welcomeForm" class="form-grid"><div class="form-field full"><p class="form-help">Tell us a little about you. You can change this any time in Settings. Everything stays on this computer.</p></div><div class="form-field full"><label>Your name</label><input name="name" maxlength="60" placeholder="e.g. Alex" required></div><div class="form-field"><label>Degree</label><input name="degree" maxlength="80" placeholder="optional"></div><div class="form-field"><label>Faculty</label><input name="faculty" maxlength="80" placeholder="optional"></div><div class="form-field full"><label>University</label><input name="university" maxlength="80" placeholder="optional"></div><div class="form-field full"><button class="button button-primary">Get started</button> <button type="button" class="button button-quiet" id="welcomeSkip">Skip for now</button></div></form></div>`);
    $('#welcomeForm').onsubmit=e=>{e.preventDefault();const fd=Object.fromEntries(new FormData(e.currentTarget).entries());Object.keys(fd).forEach(k=>fd[k]=String(fd[k]).trim());if(!fd.name)fd.name='Student';state.profile={...state.profile,...fd};done();closeModal();render();};
    $('#welcomeSkip').onclick=()=>{done();closeModal();};
    $$('[data-close-modal]').forEach(b=>b.onclick=()=>{done();closeModal();});
  }
  maybeWelcome();
  syncGlue.start();
  // Pinned PDFs: offered on start and whenever the PDF viewer is closed.
  const offerPinned=(auto=false)=>showPinned(document,{storage:localStorage,files:()=>state.files,getBlob:id=>getBlob(id),openPdf:async(blob,name,ref)=>(await import('./viewer/viewer.js')).openPdf(blob,name,ref),auto});
  setTimeout(()=>offerPinned(getPf().restoreAuto===true),900);document.addEventListener('pv-closed',()=>setTimeout(()=>offerPinned(false),0));
})();
