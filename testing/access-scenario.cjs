module.exports = async function accessScenario(lib,plugin,options={}) {
  const check=(value,message)=>{if(!value)throw new Error(message);};
  const secretId='cfs-access-synthetic';
  const ui=Object.create(plugin);
  if(plugin.app.secretStorage?.setSecret) await plugin.app.secretStorage.setSecret(secretId,'synthetic-opaque-access');
  else { ui.app=Object.create(plugin.app);Object.defineProperty(ui.app,'secretStorage',{value:{getSecret:id=>id===secretId?'synthetic-opaque-access':null}}); }
  ui.data={...plugin.data,settings:{...plugin.data.settings,email:'fixture@example.com',secretId,folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100'}};
  const session=lib.accessSession(ui);lib.observeAccess(ui,session,'folderRead',200);
  let reads=0;ui.withConnection=async task=>task({client:{config:{folderId:'100'},catalog:async()=>{reads++;return new Map([['201',{id:'201',parentId:'100',type:'page',status:'current',title:'Synthetic'}]]);},page:async()=>{reads++;},attachments:async()=>{reads++;return[];}}});
  const modal=new lib.AccessModal(ui);modal.open();await modal.verify();check(reads===3,'Read-only diagnostic action did not run expected reads');
  check(modal.contentEl.textContent.includes(plugin.t('Verified read for this connection')),'Read verified state missing');
  check(modal.contentEl.textContent.includes(plugin.t('Unverified')),'Write/trash unverified state missing');
  check(modal.contentEl.querySelector('a[href="https://id.atlassian.com/manage-profile/security/api-tokens"]'),'Official token management link missing');
  await options.onNormal?.(modal.contentEl);
  lib.observeAccess(ui,session,'pageUpdate',200);lib.observeAccess(ui,session,'attachmentUpload',200);lib.observeAccess(ui,session,'pageTrash',401);modal.render();
  check(modal.contentEl.textContent.includes('HTTP 401')&&modal.contentEl.textContent.includes('delete:page:confluence'),'Denied trash scope guidance missing');
  check(modal.contentEl.textContent.includes(plugin.t('Last actual success')),'Successful publication evidence lost after delete denial');
  await options.onDenied?.(modal.contentEl);
  lib.observeAccess(ui,session,'pageUpdate',403);modal.render();
  const text=modal.contentEl.textContent;
  check(text.includes(plugin.t('Use manual uploads')) && text.includes('write:page:confluence'),'Manual upload mode or required write scope missing');
  check(text.includes(plugin.t('Sign in to Confluence with the token owner account. Ask a space administrator to check access in Space settings under Users or Permissions.')),'Account and space administrator steps missing');
  check(text.includes(plugin.t('On the affected page, open Share and check who can edit. Browser sign-in must use the same account as the token.')),'Page editing access steps missing');
  check(modal.contentEl.querySelector('a[href="https://support.atlassian.com/confluence-cloud/docs/add-change-or-remove-peoples-access-from-your-space/"]'),'Official space access guide missing');
  check([...modal.contentEl.querySelectorAll('button')].some(button=>button.textContent===plugin.t('Copy access request')),'Administrator request action missing');
  let copied='';const clipboard=lib.fixtureActions.clipboard,originalWrite=clipboard.writeText;
  clipboard.writeText=async value=>{copied=value;};
  try {
    const card=[...modal.contentEl.querySelectorAll('.cfs-access-remediation')].find(item=>item.textContent.includes('write:page:confluence'));
    [...card.querySelectorAll('button')].find(button=>button.textContent===plugin.t('Copy access request')).click();
    await Promise.resolve();
    check(copied.includes('write:page:confluence') && copied.includes('403') && !copied.includes('synthetic-opaque-access') &&
      !copied.includes('fixture@example.com') && !copied.includes('example.atlassian.net'),'Copied access request leaked context or omitted recovery details');
  } finally { clipboard.writeText=originalWrite; }


  for (const state of ['allowed','not-listed','unavailable']) {
    lib.observeAccess(ui,session,'pageUpdate',403,{permissionCheck:{state,privateRaw:'must not persist'}});modal.render();
    check(modal.contentEl.textContent.includes(plugin.t(lib.pageEditCheckText({state}))), 'Automatic permission outcome missing');
    check(!JSON.stringify(lib.accessSnapshot(ui)).includes('must not persist'),'Permission diagnostics persisted raw data');
  }
  // Settings and same-name secret changes use the same session invalidation model.
  ui.data.settings={...ui.data.settings,email:'another-synthetic@example.com'};modal.render();
  check(Object.keys(lib.accessSnapshot(ui).operations).length===0&&!modal.contentEl.textContent.includes(plugin.t('Verified read for this connection')),'Changed account kept stale success');
  modal.close();return{opaqueToken:true,officialLink:true,unverifiedWrites:true,operationEvidence:true,invalidatedContext:true};
};
