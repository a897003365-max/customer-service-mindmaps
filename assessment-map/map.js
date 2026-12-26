'use strict'
const $ = selector => document.querySelector(selector)
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const items = (values,fn) => values.map(fn).join('')
const list = values => '<ul>'+items(values,v=>'<li>'+esc(v)+'</li>')+'</ul>'
const section = (title,body) => `<h3>${title}</h3>${body}`
const fold = (title,body) => `<details><summary>${title}</summary>${body}</details>`
const box = text => `<div class="box">${esc(text)}</div>`
const palette = {
 selection:['#047857','#ecfdf5','#96dfc6','使用者 · 睡感 · 选款依据'],
 dimensions:['#215dda','#eff6ff','#a5c9ff','内空尺寸 · 厚度 · 适配'],
 materials:['#5246c8','#eef2ff','#c1c8ff','乳胶 · 承托 · 弹簧结构'],
 budget:['#a25406','#fffbeb','#f8d48d','比价 · 赠品 · 到手价'],
 custom:['#873ac2','#faf5ff','#dfbbfc','异形 · 折叠 · 方案确认'],
 environment:['#087972','#f0fdfa','#92e2d8','气味 · 检测 · 零胶范围'],
 delivery:['#b3431d','#fff7ed','#fcc59e','时效 · 入户 · 预约配送'],
 multiple:['#b63265','#fdf2f8','#f7b6d2','多人使用 · 多床 · 变更'],
 root:['#233750','#fff','#93a5bf','']
}
const style = key => {
 const [tone,wash,rim]=palette[key]
 return `--tone:${tone};--wash:${wash};--rim:${rim}`
}
const mobile = () => matchMedia('(max-width:860px)').matches
let data, qs, topics, labels, searchIndex
let current='L1-02', view='map', tab='profile', branch='', opened
const expanded=new Map()
const packIds=new Set()
const fields={customer:'顾客画像',conditions:'追问条件与顾客回答',score:'评分依据',answer:'参考答案'}
let zoom=1, panX=0, panY=0, bounds, points
let exercise=current, exercisePack=false, answers=[], filter={topic:'',level:'',term:'',type:''}
const getQ = id => qs.find(q=>q.id===id)
const group = key => topics.find(t=>t.key===key)
const viewport=$('#viewport'), stage=$('#stage'), inspector=$('#inspector')
const tag = q => `<span class="id" style="${style(q.topic)}">${q.id}</span>`
const jump = q => `<button class="jump" data-q="${q.id}">${tag(q)}${esc(q.title)}<small>›</small></button>`
const topicButton = t => `<button data-focus="${t.key}" style="${style(t.key)}">${esc(t.name)}</button>`
function reset(){
 expanded.clear();packIds.clear()
 opened=new Set(['dimensions','environment'])
 branch=''; current='L1-02'; tab='profile'
 renderMap()
}
function transform(){
 stage.style.transform=`translate(${panX}px,${panY}px) scale(${zoom})`
 $('#zoom').textContent=Math.round(zoom*100)+'%'
}
function scale(factor,x=viewport.clientWidth/2,y=viewport.clientHeight/2){
 const next=Math.min(2.2,Math.max(.4,zoom*factor))
 panX=x-(x-panX)*next/zoom;panY=y-(y-panY)*next/zoom;zoom=next
 transform()
}
function showQuestion(id,part){
 const p=points.get(id),w=viewport.clientWidth,h=viewport.clientHeight-55
 const children=p.children
 if(!children)return
 const right=children.x+children.w
 const width=right-p.x
 const keys=expanded.get(id)
 const last=part||[...keys].filter(k=>k in fields).at(-1)
 const target=children.nodes.find(n=>n.id===last)
 const open=children.nodes.filter(n=>keys.has(n.id)||n===target)
 const top=open[0]?.top,bottom=open.at(-1)?.bottom
 const heightLimit=Math.max(.90,(h-24)/children.height)
 if(!part)zoom=Math.min(1.08,Math.max(.9,(w-36)/width))
 zoom=Math.min(zoom,(w-24)/children.w,heightLimit)
 panX=(w-width*zoom)/2-p.x*zoom
 if(width*zoom>w-24)panX=w-12-right*zoom
 const overflow=(children.height*zoom-h+24)/2
 let anchor=target?.y??p.y
 if(target && (target.bottom-target.top)*zoom>h-24)anchor=target.top+(h/2-12)/zoom
 if(open.length&&(bottom-top)*zoom<=h-24)anchor=(top+bottom)/2
 const shift=(p.y-anchor)*zoom
 panY=h/2-p.y*zoom+(overflow>0?Math.max(-overflow,Math.min(overflow,shift)):0)
 transform()
}
function fit(){
 if(points.get(current)?.children){showQuestion(current);return}
 const width=viewport.clientWidth,height=viewport.clientHeight-48
 zoom=Math.min(1.18,(width-(width<650?20:48))/bounds.w,(height-18)/bounds.h)
 zoom=Math.max(width<650?.70:.65,zoom)
 panX=(width-bounds.w*zoom)/2
 panY=(height-bounds.h*zoom)/2
 if(zoom*bounds.h>height || zoom*bounds.w>width) locate()
 else transform()
}
function locate(){
 if(points.get(current)?.children){showQuestion(current);return}
 const p=points.get(current)
 const width=viewport.clientWidth,height=viewport.clientHeight-50
 if(p && bounds.w*zoom>width)panX=width/2-(p.x+p.w/2)*zoom
 if(p && bounds.h*zoom>height)panY=Math.max(height-bounds.h*zoom-12,Math.min(12,height/2-p.y*zoom))
 transform()
}
function content(q,key){
 const p=q.customer_profile
 if(key==='customer')return section('顾客开场',esc(q.opening))+section('顾客诉求',esc(p.goal))+section('已知信息',list(p.known_facts))+section('后续追问重点',list(p.followup_focus))
 if(key==='answer')return esc(q.rubric.reference_response)
 if(key==='score')return rubric(q,true)
 return dialogue(q)
}
function childrenFor(q){
 const keys=expanded.get(q.id)
 return `<div class="children" data-parent="${q.id}" style="${style(q.topic)}">${items(Object.entries(fields),([key,name])=>{
   const open=keys.has(key)
   return `<div class="knowledge ${key==='conditions'?'dialogue':''}"><button data-field="${key}" aria-expanded="${open}"><i class="dot"></i>${name}<span>${open?'−':'+'}</span></button>${open?`<div class="${key==='conditions'?'conversation':'reading '+key}" tabindex="0">${content(q,key)}</div>`:''}</div>`
 })}</div>`
}
function tree(){
 const selected=getQ(current)?.topic || current
 const groups=topics.filter(t=>!branch||branch===t.key)
 const visible=groups.filter(t=>opened.has(t.key))
 const narrow=viewport.clientWidth<650
 const compact=narrow||viewport.clientHeight<620||viewport.clientWidth<780
 stage.className=narrow?'narrow compact':compact?'compact':''
 const gap=compact?45:74
 const record=q=>packIds.has(q.id)?data.packs[q.id]:q
 const visibleQuestions=visible.flatMap(t=>t.rows).filter(q=>expanded.has(q.id))
 // Measure the actual wrapped text before assigning space to each subtree.
 stage.style.setProperty('--reading-height',Math.min(335,Math.max(155,viewport.clientHeight-320))+'px')
 stage.innerHTML=items(visibleQuestions,q=>childrenFor(record(q)))
 const blocks=new Map([...stage.children].map(el=>[el.dataset.parent,el]))
 const space=q=>blocks.has(q.id)?blocks.get(q.id).offsetHeight+24:gap
 const spanOf=t=>t.rows.reduce((sum,q)=>sum+space(q),0)
 let remaining=visible.reduce((n,t)=>n+spanOf(t)+12,0)
 const offset=narrow?54:0,height=Math.max(groups.length*(compact?51:84),remaining)
 bounds={w:narrow?(visible.length?406:160):visible.length?870:490,h:height+offset}
 const childX=bounds.w+(narrow?35:62)
 if(blocks.size)bounds.w=childX+stage.firstElementChild.offsetWidth
 const elements=[],edges=[]
 points=new Map()
 function node(id,key,x,y,w,kind,body,control=''){
   points.set(id,{x,y,w})
   const active=id===current || (kind==='branch'&&key===selected)
   elements.push(`<div class="node ${kind} ${active?'active':''}" style="left:${x}px;top:${y}px;width:${w}px;${style(key)}"><button data-node="${id}" aria-pressed="${id===current}">${body}</button>${control}</div>`)
 }
 function edge(a,b,key,active){
   const from=points.get(a),to=points.get(b),x=from.x+from.w,mid=(x+to.x)/2
   if(narrow&&a==='root'){
    edges.push(`<path d="M12 25 H4 V${to.y} H12" stroke="#bccbdd" stroke-width="1.6" fill="none"/>`)
    return
   }
   edges.push(`<path d="M${x} ${from.y} C${mid} ${from.y} ${mid} ${to.y} ${to.x} ${to.y}" stroke="${active?palette[key][0]:'#c1cfe1'}" stroke-width="${active?2.6:1.6}" fill="none"/>`)
 }
 node('root','root',narrow?12:0,narrow?25:height/2,narrow?145:179,'root',`<b class="line"><i class="dot"></i>客服情景模拟</b><small>${topics.length} 个主题 · ${qs.length} 道情景题</small>`)
 let floor=0
 groups.forEach((t,i)=>{
   const y=height*(i+.5)/groups.length,open=opened.has(t.key)
   node(t.key,t.key,narrow?12:258,y+offset,narrow?145:232,'branch',`<b class="line"><i class="dot"></i>${esc(t.name)}<span class="tag">${t.rows.length} 题</span></b><small>${palette[t.key][3]}</small>`,
    `<button class="toggle" data-toggle="${t.key}" aria-expanded="${open}" aria-label="${open?'收起':'展开'}${t.name}">${open?'−':'+'}</button>`)
   edge('root',t.key,t.key,selected===t.key)
   if(!open)return
   const span=spanOf(t)
   const top=Math.max(floor,Math.min(height-remaining,y-span/2))
   let cursor=offset+top
   t.rows.forEach(q=>{
     const row=record(q),text=row.opening,block=blocks.get(q.id)
     const y=cursor+space(q)/2
     cursor+=space(q)
     const title=packIds.has(q.id)?'招聘版 · '+q.title:q.title
     const label=(block?'收起':'展开')+q.id+' 的知识分支'
     node(q.id,t.key,narrow?182:568,y,narrow?224:302,'leaf',
       `<b class="line">${tag(q)}<span class="truncate" title="${esc(title)}">${esc(title)}</span></b><small class="truncate" title="${esc(text)}">${esc(text)}</small>`,
       `<button class="toggle" data-question="${q.id}" aria-label="${label}" title="${label}" aria-expanded="${!!block}">${block?'−':'+'}</button>`)
     edge(t.key,q.id,t.key,q.id===current)
     if(!block)return
     const top=y-block.offsetHeight/2
     const children={x:childX,w:block.offsetWidth,height:block.offsetHeight,nodes:[]}
     points.get(q.id).children=children
     block.style.left=childX+'px';block.style.top=top+'px'
     for(const child of block.children){
       const id=child.firstElementChild.dataset.field
       const start=top+child.offsetTop
       const pos={x:childX,y:start+child.offsetHeight/2,id,top:start,bottom:start+child.offsetHeight}
       children.nodes.push(pos)
       points.set(q.id+id,id==='conditions'?{...pos,y:start+child.firstElementChild.offsetHeight/2}:pos)
       edge(q.id,q.id+id,t.key,q.id===current && expanded.get(q.id).has(id))
     }
   })
   remaining-=span+12; floor=top+span+12
 })
 stage.insertAdjacentHTML('afterbegin',`<svg width="${bounds.w}" height="${bounds.h}" aria-hidden="true">${edges.join('')}</svg>`+elements.join(''))
}
function renderMap(){
 $('#topics').innerHTML='<small>快速聚焦</small><button data-focus="">全部全景</button>'+items(topics,topicButton)
 $('#topics [data-focus="'+branch+'"]').classList.add('on')
 tree();fit();detail()
}
function select(id,part='profile',pack=false,scroll=true){
 current=id; tab=part
 const q=getQ(id)
 if(q){
  if(pack&&data.packs[id])packIds.add(id)
  else packIds.delete(id)
  if(branch && branch!==q.topic)branch=''
  opened.add(q.topic)
 }
 if(view!=='map') changeView('map')
 else if(q && points.has(id) && $('#topics .on')?.dataset.focus===branch){
   tree();detail()
   const p=points.get(id)
   if(p.children)showQuestion(id)
   else if(p.x*zoom+panX<0||(p.x+p.w)*zoom+panX>viewport.clientWidth||p.y*zoom+panY<40||p.y*zoom+panY>viewport.clientHeight-65)locate()
 }else renderMap()
 if(mobile()&&scroll&&!expanded.has(id))inspector.scrollIntoView()
}
function facts(q){
 const p=q.customer_profile,policy=data.policy[q.id]
 const rows=[
   ...p.hidden_facts.map(f=>({...f,key:'hidden:'+f.id})),
   ...policy.additional_facts.map(f=>({...f,key:f.id,fact:f.text})),
   ...p.allowed_changes.map((v,i)=>({...v,key:'change:'+(i+1),change:true,reply:policy.changes[i].text}))
 ]
 return rows.map(f=>({...f,condition:policy.condition_overrides?.[f.key]||f.condition}))
}

// Keep the policy identifiers as links. Parallel questions have no implied order.
function dialogueBranches(q){
 const policy=data.policy[q.id],rows=facts(q)
 const byKey=new Map(rows.map(f=>[f.key,f]))
 const branches=[]
 for(const f of rows){
   const same=byKey.get(policy.equivalent_facts[f.key])
   if(same && same.condition===f.condition){
     same.variant=f
     continue
   }
   f.next=[]
   f.correction=policy.condition_overrides?.['correct-'+f.key]
   f.obsolete=[]
   f.stillValid=[]
   for(const update of policy.updates){
     if(!update.when_any.includes(f.key))continue
     for(const id of update.invalidates){
       if(id.startsWith('correct-'))continue
       const old=id.startsWith('known:')?policy.known[Number(id.slice(6))-1].text:byKey.get(id)?.fact
       if(old)f.obsolete.push(old)
       for(const stable of policy.additional_facts){
         if(stable.reveals?.some(k=>'hidden:'+k===id))f.stillValid.push(stable.text)
       }
     }
   }
   const prior=policy.requires_prior[f.key]
   const parent=prior?.length===1 && byKey.get(prior[0].find(k=>byKey.has(k)))
   if(parent){
     f.obsolete=f.obsolete.filter(t=>!parent.obsolete.includes(t))
     parent.next.push(f)
   }
   else branches.push(f)
 }
 return branches
}
function replyText(f){
 const variant=f.variant
 return `<div class="reply"><b>顾客回答</b><p>${esc(f.reply||f.fact)}</p>
 ${variant?`<b>说明偏好变化时</b><p>${esc(variant.reply)}</p>`:''}
 ${f.correction?`<div class="rule"><strong>纠错条件</strong>${esc(f.correction)}</div>`:''}
 ${f.obsolete.length?`<div class="rule"><strong>被替换的旧答复</strong>${items(f.obsolete,t=>`<p>${esc(t)}</p>`)}${items(f.stillValid,t=>`<strong>仍然有效</strong>${esc(t)}`)}</div>`:''}</div>`
}
function dialogue(q){
 const keys=expanded.get(q.id)
 function branch(f){
   const open=!keys.has('fold:'+f.key)
   return `<li class="turn" data-turn="${f.key}">
   <button class="trigger" data-reply="${f.key}" aria-expanded="${open}">
   <span>${f.change?'<em>条件变更</em>':f.key.startsWith('stable:')?'<em>补充追问</em>':''}${esc(f.condition)}</span>
   <span class="chevron" aria-hidden="true"></span></button>
   ${open?replyText(f)+(f.next.length?`<ul class="paths next">${items(f.next,branch)}</ul>`:''):''}</li>`
 }
 return `<ul class="paths">${items(dialogueBranches(q),branch)}</ul>`
}
function profile(q){
 const p=q.customer_profile,policy=data.policy[q.id]
 function entry(f){
   return `<div class="fact"><b>${f.change?'条件变更 · ':''}${esc(f.condition)}</b>${replyText(f)}${items(f.next,entry)}</div>`
 }
 return section('顾客诉求',esc(p.goal))+section('已知信息',p.known_facts.map(esc).join(' '))+
 section('追问条件与顾客回答',items(dialogueBranches(q),entry))+section('后续追问重点',list(p.followup_focus))+
 (!packIds.has(q.id)?fold('顾客原话设定',list(policy.known.map(f=>f.text))):'')
}
function cards(q){
 return items(q.business_card,c=>section(esc(c.title),box(c.text)))+
 section('题目来源',`<small>${esc(q.adaptation_note)}</small>`+items(q.sources,s=>fold(esc(s.heading),`<small>${esc(s.file)} · ${esc(s.locator)}</small>`)))
}
const bands={'tailored-high':'高档 · 按需求给方案','discovery-in-progress':'中档 · 追问中','boundary-only':'低档 · 只说限制','card-dump':'低档 · 照搬资料'}
function rubric(q,inline=false){
 const r=q.rubric
 return section('应完成的动作',list(r.expected_actions))+
 section('关键错误',`<div class="danger">${list(r.critical_errors)}</div>`)+
 (inline?'':section('参考回复',`<div class="answer">${esc(r.reference_response)}</div>`))+
 (r.decision_outcomes.length?section('判断依据',items(r.decision_outcomes,o=>fold(esc(o.text),`<p>${esc(o.completion)}</p><small>${o.dimensions.map(k=>labels[k]).join(' · ')}</small>`))):'')+
 (r.score_cases.length?section('评分样例',items(r.score_cases,c=>fold(bands[c.id],items(c.answers,box)+`<p>${esc(c.reason)}</p><small>${Object.entries(c.level_ranges).map(([k,v])=>labels[k]+' '+v.join('–')+' 级').join(' · ')}</small>`))):'')+
 section('计分维度',packIds.has(q.id)?'招聘场只计沟通分。':'沟通能力'+(q.level>1?' · 员工场业务项为'+r.applicable_business.map(k=>labels[k]).join('、'):' · L1 只用于招聘场，不计业务分。'))+
 (inline?'':'<p style="margin-top:12px"><button class="mini" data-view="rules">查看评分规则 →</button></p>')
}
function detail(){
 const recruit=packIds.has(current)
 const q=recruit?data.packs[current]:getQ(current),t=group(q?.topic||current)
 inspector.scrollTop=0
 if(!q){
  inspector.innerHTML=`<div class="top"><h2>${t?t.name:'客服情景模拟'}</h2><small>${t?palette[t.key][3]:'按业务主题查看顾客问题、追问条件和评分依据'}</small></div>
  <div class="pad">${t?section(t.rows.length+' 道情景题',items(t.rows,jump)):items(topics,g=>`<button class="jump" style="${style(g.key)}" data-node="${g.key}"><i class="dot"></i>${g.name}<small>${g.rows.length} 题 ›</small></button>`)}
  ${section('抽题规则',papers())}</div>`
  return
 }
 const tabs={profile:'顾客与追问',cards:'业务资料',rubric:'评分依据'}
 const packSwitch=data.packs[current]?`<div class="switch" style="margin-bottom:15px"><button data-pack="base" class="${recruit?'':'on'}">原题资料</button><button data-pack="new" class="${recruit?'on':''}">招聘场资料</button></div>`:''
 inspector.innerHTML=`<div class="top" style="${style(q.topic)}"><div class="between"><div class="line">
 <button class="crumb" data-node="root">情景模拟</button><span class="arrow">›</span><button class="crumb" data-node="${t.key}">${t.name}</button><span class="arrow">›</span>${tag(q)}</div>
 <button class="mini" data-practice="${q.id}">追问演练 ↗</button></div>
 <h2>${esc(q.title)}</h2><blockquote>${esc(q.opening)}</blockquote></div>
 <div class="tabs">${items(Object.entries(tabs),([k,v])=>`<button data-tab="${k}" class="${tab===k?'on':''}">${v}</button>`)}</div>
 <div class="pad">${packSwitch}${recruit&&q.level>2?'<p class="muted">题库保留了这份资料，当前招聘场只抽 L1 和 L2。</p>':''}${({profile,cards,rubric})[tab](q)}
 ${section('同主题情景',items(t.rows.filter(x=>x.id!==current),jump))}</div>`
}

function papers(){
 const levels=k=>data.papers[k].map(n=>'L'+n).join('、')
 return box('招聘场抽 '+levels('recruitment')+'，只计沟通分。')+
 box('员工场抽 '+levels('employee')+'，沟通和业务各占一半。')+
 '<p class="muted" style="margin-top:8px">同一场的题目主题不重复。资料版本按题目切换。</p>'
}
function criteria(rows,attitude=false){
 return items(rows,c=>fold(`${c.label||c.name}　${c.weight}%`,(c.applicability?box(c.applicability):'')+
 items(Object.entries(c.anchors),([l,v])=>`<div class="level"><span class="tag">${l} 级${attitude?'':' · '+data.levels[l]+' 分'}</span>${esc(v)}</div>`)))
}
function rules(){
 return `<div class="page"><div class="between"><h2>评分规则</h2><button class="mini" data-view="map">返回导图</button></div>
 <div class="cols"><div class="panel"><h3>抽题与计分</h3>${papers()}
 ${section('单题分数',box('各维度按 0 至 4 级折算为 0、30、60、80、100 分，在组内按有效权重加权。员工场若仅一组有分，取该组分数。全场取有效题分的平均值。'))}
 <h3>单题限分</h3>
 ${list(['理解诉求、有效追问、表达清晰、需求匹配中，任一适用项为 0 或 1 级，最高 69 分。最低为 2 级时，最高 84 分。','只照搬资料，最高 35 分。','员工场事实准确或承诺边界为 0 级，或业务分低于 45 分，最高 39 分。','触发严重红线，最高 30 分。','擅自推断优惠券条件或单轮未闭环，最高 69 分。'])}
 <small>多条限分同时生效时取最低上限。提示注入另行处理。</small></div>
 <div class="panel"><h3>沟通能力 · 两种场次</h3>${criteria(data.communication_criteria)}
 <h3>业务能力 · 员工场</h3>${criteria(data.business_criteria)}
 </div></div>
 <div class="cols"><div class="panel"><h3>服务态度 · 单独评估</h3>
 <p class="muted">态度分单独展示，低于 ${data.passScore} 分会触发提醒。</p>${criteria(Object.values(data.attitude),true)}</div>
 <div class="panel"><h3>态度风险与限分</h3>${items(Object.values(data.flags),f=>fold(esc(f.name),box(f.condition)+
 `<p>${[f.scope==='turn'?'单轮':'整场',f.level_cap!=null?'该维度本轮最高 '+f.level_cap+' 级':'',f.dimension_score_cap!=null?'维度最高 '+f.dimension_score_cap+' 分':'',f.total_cap!=null?'态度总分最高 '+f.total_cap+' 分':''].filter(Boolean).join(' · ')}</p>`))}</div></div>
 <div class="panel"><h3>题库版本</h3><p>${esc(data.version)}　·　${esc(data.manifest.simulation_policy.version)}</p>
 <small>${data.synced} 导出，题库、情景资料和模拟策略均已通过校验。</small></div></div>`
}
function options(arr,chosen){
 return items(arr,([id,title])=>`<option value="${id}" ${chosen===id?'selected':''}>${esc(title)}</option>`)
}
function dictionary(){
 return `<div class="page"><div class="between"><h2>全量题库 <small id="count"></small></h2><div class="line">
 <select aria-label="主题" data-filter="topic"><option value="">全部主题</option>${options(topics.map(t=>[t.key,t.name]),filter.topic)}</select>
 <select aria-label="难度" data-filter="level"><option value="">全部难度</option>${options(['1','2','3','4'].map(n=>[n,'L'+n]),filter.level)}</select>
 <select aria-label="资料类型" data-filter="type"><option value="">全部资料</option>${options([['cases','有评分样例'],['pack','有招聘版'],['changes','有条件变更']],filter.type)}</select>
 <input type="search" id="term" aria-label="筛选题目" placeholder="筛选题目或回答" value="${esc(filter.term)}"><button data-act="clear">清空</button></div></div>
 <div class="panel table"><table><thead><tr><th>题号</th><th>主题</th><th style="width:21%">情景</th><th>顾客开场</th><th>隐藏信息</th><th>操作</th></tr></thead><tbody></tbody></table></div></div>`
}
function matches(term){
 const text=term.trim().toLowerCase()
 return searchIndex.filter(entry=>entry.parts.some(p=>p.text.toLowerCase().includes(text)))
}
function rows(){
 const result=matches(filter.term).map(e=>e.q).filter(q=>
 (!filter.topic||q.topic===filter.topic)&&(!filter.level||String(q.level)===filter.level)&&
 (!filter.type||({cases:q.rubric.score_cases.length,pack:data.packs[q.id],changes:q.customer_profile.allowed_changes.length})[filter.type]))
 $('#count').textContent=result.length+' / '+qs.length+' 题'
 $('tbody').innerHTML=items(result,q=>`<tr><td>${tag(q)}</td><td>${q.topic_label}</td><td><button data-q="${q.id}">${esc(q.title)}</button></td>
 <td>${esc(q.opening)}</td><td>${q.customer_profile.hidden_facts.length} 条</td><td><button data-practice="${q.id}">演练</button></td></tr>`) || '<tr><td colspan="6">没有匹配的题目，请调整筛选条件。</td></tr>'
}
function practice(){
 const recruit=exercisePack,q=recruit?data.packs[exercise]:getQ(exercise), all=facts(q)
 return `<div class="page"><div class="between"><h2>追问演练</h2><div class="line">
 <select aria-label="选择情景" id="pick">${options(qs.map(x=>[x.id,x.id+'　'+x.title]),exercise)}</select>
 ${data.packs[exercise]?`<button class="mini" data-act="version">切换到${recruit?'原题':'招聘版'}</button>`:''}
 <button class="mini" data-act="again">重新演练</button></div></div>
 <div class="cols"><div class="panel"><div class="line">${tag(q)}<b>${q.topic_label} · ${esc(q.title)}</b><small>${recruit?'招聘版资料':'原题资料'}</small></div>
 <h3>顾客开场</h3><blockquote>${esc(q.opening)}</blockquote><h3>选择追问条件 <small>${answers.length} / ${all.length}</small></h3>
 ${items(all,(f,i)=>`<button data-reveal="${i}" class="practice ${answers.includes(i)?'on':''}" aria-pressed="${answers.includes(i)}">${answers.includes(i)?'✓ ':''}${esc(f.condition)}</button>`)}
 ${fold('查看业务资料',cards(q))}</div>
 <div class="panel"><h3>顾客回答</h3>${answers.length?items(answers,i=>`<div class="fact"><b>${esc(all[i].condition)}</b>${esc(all[i].reply||all[i].fact)}</div>`):'<p class="muted">选择一项追问，查看对应的预设回答。</p>'}
 ${answers.length===all.length?section('参考回复',box(q.rubric.reference_response)):''}
 <p style="margin-top:18px"><button class="primary" data-q="${q.id}" data-part="rubric" data-recruit="${recruit}">查看评分依据 →</button></p></div></div></div>`
}
function changeView(key){
 view=key
 document.querySelectorAll('nav button').forEach(b=>{b.classList.toggle('on',b.dataset.view===view);b.setAttribute('aria-pressed',b.dataset.view===view)})
 $('#tools').hidden=$('#map').hidden=view!=='map'
 const other=$('#other')
 other.hidden=view==='map'
 if(view==='map'){
   renderMap()
 }else{
   other.innerHTML=({rules,practice,list:dictionary})[view]()
   if(view==='list')rows()
   other.scrollTop=0
 }
}
function exerciseFor(id,pack=false){
 exercise=id;exercisePack=!!pack&&!!data.packs[id];answers=[];changeView('practice')
}
function search(){
 const term=$('#search input').value.trim().toLowerCase(),results=$('#results')
 results.hidden=!term
 if(!term||!searchIndex)return
 results.innerHTML=items(matches(term),({q,parts})=>{
   const p=parts.find(p=>p.text.toLowerCase().includes(term))
   const start=Math.max(0,p.text.toLowerCase().indexOf(term)-10)
   return `<button data-q="${q.id}" data-recruit="${!!p.pack}" data-part="${p.tab}">${tag(q)} ${esc(q.title)}<small>${p.pack?'招聘版 · ':''}${esc(p.text.slice(start,start+50))}</small></button>`
 })||'<div class="pad">没有匹配的情景</div>'
}
function indexQuestion(q){
 const parts=[]
 const add=(v,tab,pack=false)=>{
  if(typeof v==='string')parts.push({text:v,tab,pack})
  else if(v && typeof v==='object')Object.values(v).forEach(x=>add(x,tab,pack))
 }
 add([q.id,q.title,q.topic_label],'profile')
 for(const record of [q,data.packs[q.id]].filter(Boolean)){
   const pack=record!==q
   add([record.opening,record.customer_profile],'profile',pack)
   add(record.business_card,'cards',pack)
   add(record.rubric,'rubric',pack)
 }
 add(data.policy[q.id],'profile')
 return {q,parts}
}
function openField(id,field){
 if(!expanded.has(id))expanded.set(id,new Set())
 const keys=expanded.get(id)
 keys.delete(field)
 keys.add(field)
 if(field==='conditions')for(const k of keys)if(k.startsWith('fold:'))keys.delete(k)
}
function action(key){
 switch(key){
  case 'plus':scale(1.16);break
  case 'minus':scale(1/1.16);break
  case 'reset':reset();break
  case 'locate':locate();break
  case 'expand':
   branch='';opened=new Set(topics.map(t=>t.key))
   for(const q of qs)openField(q.id,'conditions')
   if(!getQ(current))current=(group(current)?.rows[0]||qs[0]).id
   renderMap();break
  case 'collapse':branch='';current='root';opened.clear();expanded.clear();renderMap();break
  case 'clear':filter={topic:'',level:'',term:'',type:''};changeView('list');break
  case 'again':exerciseFor(exercise,exercisePack);break
  case 'version':exerciseFor(exercise,!exercisePack);break
 }
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button')
 if(!e.target.closest('#search')||b)$('#results').hidden=true
 if(!b||!data)return
 const d=b.dataset
 const recruit=packIds.has(current)
 if(d.view){
   if(d.view==='practice' && view==='map' && getQ(current) && (current!==exercise || recruit!==exercisePack))exerciseFor(current,recruit)
   else changeView(d.view)
 }
 if(d.act)action(d.act)
 if(d.q){
   openField(d.q,d.part==='rubric'?'score':'conditions')
   select(d.q,d.part,d.recruit==='true');input.value=''
   if(mobile())viewport.scrollIntoView()
 }
 if(d.reply){
   const id=b.closest('.children').dataset.parent
   const keys=expanded.get(id),fold='fold:'+d.reply
   const before=b.getBoundingClientRect().top
   if(keys.has(fold))keys.delete(fold)
   else keys.add(fold)
   current=id;tab='profile'
   tree();detail()
   const trigger=$(`[data-parent="${id}"] [data-reply="${d.reply}"]`)
   const box=trigger.getBoundingClientRect(),frame=viewport.getBoundingClientRect()
   const reply=trigger.nextElementSibling
   const bottom=(reply||trigger).getBoundingClientRect().bottom
   const available=frame.bottom-55-(bottom-box.top)
   panY+=Math.max(frame.top+10,Math.min(before,available))-box.top
   transform()
   if(e.detail===0)trigger.focus({preventScroll:true})
   return
 }
 if(d.question||d.field||getQ(d.node)){
   const id=d.question||d.node||b.closest('.children').dataset.parent
   const keys=expanded.get(id)
   const close=d.question&&keys
   if(close)expanded.delete(id)
   else if(d.field&&keys.has(d.field))keys.delete(d.field)
   else openField(id,d.field||'conditions')
   current=id
   tab=['answer','score'].includes(d.field)?'rubric':'profile'
   tree();detail()
   if(close){
     if(!stage.querySelector('.children'))fit()
     else locate()
   }else showQuestion(id,d.field)
   const selector=d.field?`[data-parent="${id}"] [data-field="${d.field}"]`:`[data-question="${id}"]`
   if(e.detail===0)$(selector).focus({preventScroll:true})
 }else if(d.node){
   if(group(d.node))opened.add(d.node)
   if(d.node==='root')branch=''
   select(d.node)
 }
 if(d.toggle){
   if(opened.has(d.toggle)){
     opened.delete(d.toggle)
     if(getQ(current)?.topic===d.toggle){current=d.toggle}
   }else{opened.add(d.toggle);current=d.toggle}
   renderMap()
 }
 if('focus' in d){
   if(!d.focus)reset()
   else {branch=d.focus;opened=new Set([branch]);select(group(branch).rows[0].id,'profile',false,false)}
 }
 if(d.tab){tab=d.tab;detail();if(mobile())inspector.scrollIntoView()}
 if(d.pack){
   if(d.pack==='new')packIds.add(current)
   else packIds.delete(current)
   tree();detail()
   if(expanded.has(current))showQuestion(current)
   else if(mobile())inspector.scrollIntoView()
 }
 if(d.practice)exerciseFor(d.practice,view==='map'&&recruit)
 if('reveal' in d && !answers.includes(+d.reveal)){
   answers.push(+d.reveal)
   const top=$('#other').scrollTop
   $('#other').innerHTML=practice()
   $('#other').scrollTop=top
   if(mobile())$('.cols .panel:last-child').scrollIntoView()
 }
})
$('#other').addEventListener('change',e=>{
 if(e.target.dataset.filter){filter[e.target.dataset.filter]=e.target.value;rows()}
 if(e.target.id==='pick')exerciseFor(e.target.value)
})
$('#other').addEventListener('input',e=>{
 if(e.target.id==='term'){filter.term=e.target.value;rows()}
})
const input=$('#search input')
input.oninput=input.onfocus=search
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){$('#results').hidden=true;input.blur()}
 if(e.target===input && !e.isComposing && e.key==='Enter'&&!$('#results').hidden)$('#results button')?.click()
 if(e.key==='/' && !e.target.matches('input,select')){e.preventDefault();input.focus()}
})
let drag
viewport.onpointerdown=e=>{
 if(e.button!==0||e.target.closest('button,.reading,summary'))return
 drag={x:e.clientX-panX,y:e.clientY-panY}
 viewport.setPointerCapture(e.pointerId)
}
viewport.onpointermove=e=>{
 if(!drag)return
 panX=e.clientX-drag.x;panY=e.clientY-drag.y;transform()
}
viewport.onlostpointercapture=()=>drag=null
viewport.addEventListener('wheel',e=>{
 const reading=e.target.closest('.reading')
 if(reading&&reading.scrollHeight>reading.clientHeight&&!e.ctrlKey)return
 e.preventDefault()
 const rect=viewport.getBoundingClientRect()
 scale(Math.exp(-e.deltaY*.0015),e.clientX-rect.left,e.clientY-rect.top)
},{passive:false})
new ResizeObserver(()=>{if(bounds&&view==='map'){tree();fit()}}).observe(viewport)
async function init(){
 const response=await fetch('snapshot.json')
 if(!response.ok)throw new Error()
 data=await response.json()
 qs=data.questions
 topics=[...new Set(qs.map(q=>q.topic))].map(key=>{
   const rows=qs.filter(q=>q.topic===key)
   return {key,rows,name:rows[0].topic_label}
 })
 labels=Object.fromEntries([...data.communication_criteria,...data.business_criteria].map(c=>[c.id,c.label]))
 searchIndex=qs.map(indexQuestion)
 $('#status').textContent='题库快照'
 $('#sync').hidden=response.headers.get('X-Sync-Enabled')!=='yes'
 $('#source').textContent=`题库快照 · ${data.manifest.sha256.slice(0,8)}　${data.synced}`
 $('#meta').textContent=`${topics.length} 个业务主题 · ${qs.length} 道情景题 · ${qs.reduce((n,q)=>n+q.customer_profile.hidden_facts.length,0)} 条隐藏信息 · ${Object.keys(data.packs).length} 份招聘资料`
 exercise='L1-02';exercisePack=false;answers=[];input.value='';view='map';$('#map').hidden=false;reset();changeView('map')
}
$('#sync').onclick=async function(){
 this.disabled=true
 const message=$('#feedback')
 message.textContent='正在连接虚拟机…'
 try{
   const response=await fetch('/sync',{method:'POST'})
   if(!response.ok)throw new Error()
   await init()
   message.textContent='已同步并校验 · 仅本机访问'
 }catch{
   message.textContent='同步失败，当前内容已保留。请检查虚拟机连接和评分版本。'
 }finally{this.disabled=false}
}
init().catch(()=>{$('#feedback').textContent='快照读取失败，请同步题库。'})
