function renderPageOrderReview(modal, parent) {
  const review = modal.review?.pageOrder; if (!review || !review.pending && !review.plans.length) return;
  const t = modal.t, section = parent.createEl('details', { cls: 'cfs-page-order' });
  section.open = Boolean(review.pending || modal.pageOrderOpen);
  section.addEventListener('toggle', () => { modal.pageOrderOpen = section.open; });
  section.createEl('summary', { text: t('Numbered document order') });
  section.createEl('p', { cls: 'cfs-field-hint', text: t('Use the numbers in your filenames. Page IDs, document text and attachments are kept. Folder positions are not changed.') });
  if (review.pending) {
    const job = review.pending;
    const completed = job.parents.reduce((n, parent) => n + parent.completed, 0), uncertain = job.parents.some(parent => parent.inFlight !== null);
    section.createEl('p', { attr: { role: 'status' }, text: t('Saved order changes: {count} verified moves.', { count: completed }) + (uncertain ? ' ' + t(PAGE_ORDER_UNKNOWN) : '') });
    new Setting(section).addButton(button => button.setButtonText(t('Check and continue page order')).setDisabled(modal.busy).onClick(() => applyPageOrderFromModal(modal, 'resume')))
      .addButton(button => button.setButtonText(t('Keep current order')).setDisabled(modal.busy).onClick(() => applyPageOrderFromModal(modal, 'keep')));
    return;
  }
  new Setting(section).setName(t('Order numbered pages after upload')).setDesc(t('Only reviewed folders affected by the selected upload are ordered.'))
    .addToggle(toggle => toggle.setValue(modal.orderAfterUpload !== false).setDisabled(modal.busy).onChange(value => { modal.orderAfterUpload = value; }));
  for (const plan of review.plans) {
    const row = section.createDiv({ cls: 'cfs-page-order-plan' });
    row.createEl('h4', { text: plan.path });
    if (plan.before.length) row.createEl('p', { cls: 'cfs-order-list', text: t('Current order') + ': ' + plan.before.map(item => item.title).join(' → ') });
    if (plan.target.length) row.createEl('p', { cls: 'cfs-order-list', text: t('Number order') + ': ' + plan.target.map(item => item.title).join(' → ') });
    if (plan.reason || plan.waiting) row.createEl('p', { cls: 'cfs-field-hint', text: plan.reason ?? t('Upload the reviewed name changes first. Ordering follows successful publication.') });
    if (plan.ready && !plan.reason) new Setting(row).setName(t('Position changes: {count}', { count: plan.moves }))
      .addToggle(toggle => toggle.setValue(modal.orderSelection?.has(plan.key) ?? false).setDisabled(modal.busy).onChange(value => {
        modal.orderSelection ??= new Set(); if (value) modal.orderSelection.add(plan.key); else modal.orderSelection.delete(plan.key);
        modal.orderButton?.setDisabled(modal.busy || !modal.orderSelection.size);
      }));
  }
  if (review.plans.some(plan => plan.ready && !plan.reason)) new Setting(section).addButton(button => {
    modal.orderButton = button; button.setButtonText(t('Apply selected page orders')).setDisabled(modal.busy || !modal.orderSelection?.size)
      .onClick(() => applyPageOrderFromModal(modal, 'apply'));
  });
}

async function applyPageOrderFromModal(modal, action) {
  if (modal.busy || !modal.opened || !modal.review?.pageOrder) return;
  const review = modal.review.pageOrder, keys = [...modal.orderSelection ?? []];
  modal.busy = true; modal.cancelled = false; modal.render();
  let refresh = false;
  try {
    activateRemoteConnection(modal.plugin, modal); modal.guard();
    const message = action === 'keep' ? 'Read and keep the current remote order? The saved before-order and any uncertain response are archived. An uncertain request might still finish later; check changes again before a new order review.' :
      action === 'resume' ? 'Verify the saved position changes and continue only unstarted moves? Uncertain moves are never blindly repeated.' :
      'Apply the selected numbered page orders? Page IDs, document text, attachments and local files are kept.';
    if (!await confirmSyncTask(modal, modal.t('Numbered document order'), modal.t(message), modal.t(action === 'keep' ? 'Keep current order' : 'Apply'))) return;
    modal.guard();
    const result = await modal.plugin.operation('Numbered document order', ({ client, profile, save }) => {
      const control = { check: () => modal.guard() };
      if (action === 'keep') return keepCurrentPageOrder(modal.app, client, profile, save, control);
      if (action === 'resume') return resumePageOrder(modal.app, client, profile, save, control);
      return applyPageOrder(modal.app, client, profile, save, review, keys, control);
    }, { pageOrder: true, check: () => modal.guard() });
    modal.guard(); modal.orderSelection?.clear();
    modal.status = action === 'keep' ? modal.t(result.snapshots.some(item => item.unavailable) ? 'The saved order review is archived. Some current positions could not be verified; check access and changes again.' : 'The current order was kept. The previous review is archived; check changes again.') :
      modal.t('Page order verified: {folders} folders, {moves} moves.', { folders: result.ordered, moves: result.moved });
    refresh = true;
  } catch (error) { modal.status = localizedError(error, modal.plugin.language); refresh = true; }
  finally {
    modal.busy = false;
    if (refresh && modal.opened) {
      const status = modal.status; await modal.load(); modal.status = status;
    }
    if (modal.opened) modal.render();
  }
}
