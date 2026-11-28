const spaces = await listTaskSpaces();
for (const s of spaces) { try { const t = await taskSpace(s.id); await t.finish({ keep: [] }); console.log('closed', s.id); } catch(e){ console.log('skip', s.id, e.message); } }
