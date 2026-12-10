// Reads STEP files with OpenCascade (occt-import-js) inside the sandboxed page. Output is in metres.
let occt = null;
window.addEventListener('message', async (event) => {
  const data = event.data;
  if (!data || data.type !== 'read-step') return;
  const reply = (msg, transfer) => event.source.postMessage({ id: data.id, ...msg }, '*', transfer);
  try {
    occt = occt || (await occtimportjs({ wasmBinary: data.wasm }));
    const result = occt.ReadStepFile(new Uint8Array(data.bytes), {
      linearUnit: 'meter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.35,
    });
    const transfer = [];
    const meshes = (result.meshes || []).map((m) => {
      const position = Float32Array.from(m.attributes.position.array);
      const normal = m.attributes.normal ? Float32Array.from(m.attributes.normal.array) : null;
      const index = Uint32Array.from(m.index.array);
      transfer.push(position.buffer, index.buffer);
      if (normal) transfer.push(normal.buffer);
      return { name: m.name, color: m.color, brep_faces: m.brep_faces, position, normal, index };
    });
    reply({ result: { success: result.success, meshes } }, transfer);
  } catch (e) {
    reply({ error: "Couldn't read this STEP file: " + ((e && e.message) || e) });
  }
});
window.parent.postMessage({ type: 'step-reader-ready' }, '*');
