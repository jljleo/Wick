const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function taskStatus(row){
 if(row.busy)return '执行中';
 if(row.lastRunStatus==='failed')return '执行失败';
 if(row.lastRunStatus==='interrupted')return '执行中断';
 return ({proposed:'待批准',needs_review:'待审查',accepted:'已验收',failed:'执行失败',cancelled:'已停止'})[row.lastTaskStatus]??(row.hasMessages?'讨论中':'未开始');
}
export function treeRows(projects,{expanded=new Set(),query=''}={}){
 const result=[],search=query.trim().toLocaleLowerCase();
 for(const p of projects){
  const workspaces=p.workspaces.map(w=>({...w,sessions:w.sessions.filter(s=>!s.archivedAt&&(!search||s.title.toLocaleLowerCase().includes(search)||w.name.toLocaleLowerCase().includes(search)||p.name.toLocaleLowerCase().includes(search)))})).filter(w=>!search||w.sessions.length);
  if(search&&!workspaces.length)continue;
  const pk='p:'+p.id,po=!!search||expanded.has(pk);
  result.push({kind:'project',key:pk,pid:p.id,item:p,open:po});
  if(!po)continue;
  for(const w of workspaces){const wk='w:'+w.id,wo=!!search||expanded.has(wk);
   result.push({kind:'workspace',key:wk,parent:pk,pid:p.id,wid:w.id,item:w,open:wo});
   if(wo)for(const s of w.sessions)result.push({kind:'task',key:'s:'+s.id,parent:wk,pid:p.id,wid:w.id,item:s});
  }
 }
 return result;
}
export function renderProjectTree(projects,options={}){
 const icon=options.icon??(()=>''),rows=treeRows(projects,options);
 const action=(label,data)=>`<button type="button" ${data} aria-label="${escape(label)}" class="tree-action" title="${escape(label)}">${icon('dots')||'⋯'}</button>`;
 const task=row=>{
  const s=row.item,active=s.id===options.selectedSession,renaming=s.id===options.renamingSession,opened=s.id===options.openSessionMenu;
  return `<div class="session-row tree-task ${active?'active':''}" role="none" data-session-row="${s.id}">
   ${renaming?`<input data-session-rename-input="${s.id}" aria-label="任务新名称" maxlength="120" value="${escape(s.title)}"><button type="button" data-rename-confirm="${s.id}">保存</button>`:`<button role="treeitem" aria-level="3" aria-selected="${active}" data-tree-key="${row.key}" data-tree-parent="${row.parent}" class="session-row-main" type="button" title="${escape(s.title)}" data-session-select="${s.id}">${icon('chat')}<strong>${escape(s.title)}</strong><small>${options.dirty?.has(s.id)?'草稿未保存':taskStatus(s)}</small></button>${action(s.title+'的操作',`data-session-menu="${s.id}" aria-haspopup="true" aria-expanded="${opened}"`)}`}
   ${opened?`<div class="session-row-actions" popover="auto"><button data-session-rename="${s.id}">重命名</button><button data-session-archive="${s.id}" data-archive-value="true">归档任务</button><button class="danger-text" data-session-delete="${s.id}">删除任务…</button></div>`:''}
  </div>`;
 };
 let html='';
 for(const p of rows.filter(r=>r.kind==='project')){
  html+=`<div class="tree-project" role="none"><div class="tree-branch-row"><button type="button" role="treeitem" aria-level="1" aria-expanded="${p.open}" data-tree-key="${p.key}" data-tree-toggle="${p.key}" class="tree-branch" title="${escape(p.item.name)}"><span class="tree-chevron ${p.open?'open':''}">${icon('chevronDown')||'⌄'}</span>${icon('folder')}<strong>${escape(p.item.name)}</strong></button>${action(p.item.name+'的操作',`data-project-menu="${p.pid}"`)}</div>`;
  if(p.open){html+='<div class="tree-children" role="group">';const workspaces=rows.filter(r=>r.kind==='workspace'&&r.pid===p.pid);
   for(const w of workspaces){html+=`<div role="none"><div class="tree-branch-row"><button type="button" role="treeitem" aria-level="2" aria-expanded="${w.open}" data-tree-key="${w.key}" data-tree-parent="${w.parent}" data-tree-toggle="${w.key}" class="tree-branch" title="${escape(w.item.path)}"><span class="tree-chevron ${w.open?'open':''}">${icon('chevronDown')||'⌄'}</span>${icon('folder')}<span>${escape(w.item.name)}</span></button><button type="button" class="tree-action" data-workspace-new="${w.wid}" data-owner-project="${w.pid}" title="新建任务" aria-label="在${escape(w.item.name)}新建任务">${icon('plus')||'+'}</button>${action(w.item.name+'的操作',`data-workspace-menu="${w.wid}" data-owner-project="${w.pid}"`)}</div>`;
    if(w.open){html+='<div class="tree-children" role="group">';const tasks=rows.filter(r=>r.kind==='task'&&r.wid===w.wid);html+=tasks.map(task).join('')||'<div class="tree-empty">暂无任务</div>';html+='</div>';}
    html+='</div>';
   }
   html+='</div>';
  }
  html+='</div>';
 }
 return html||`<div class="session-empty">${options.query?'没有匹配任务':'暂无项目，请添加本地项目'}</div>`;
}
