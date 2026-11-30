// Shared by the host and the isolated renderer. Never forward arbitrary Mermaid configuration.
const CODES = Object.freeze(['LIMIT', 'SETTINGS', 'UNSAFE', 'TYPE', 'SYNTAX', 'SIZE', 'TIMEOUT']);
function fail(code) { const error = new Error(code); error.code = code; throw error; }
function record(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key));
}
function numeric(value, minimum, maximum) {
  return Number.isInteger(value) && value >= minimum && value <= maximum;
}
function layoutOptions(value) {
  if (!record(value, ['flowchart', 'themeVariables'])) fail('SETTINGS');
  const options = {};
  if (Object.hasOwn(value, 'flowchart')) {
    if (!record(value.flowchart, ['nodeSpacing', 'rankSpacing', 'padding'])) fail('SETTINGS');
    const flowchart = {};
    for (const key of Object.keys(value.flowchart)) {
      if (!numeric(value.flowchart[key], key === 'padding' ? 0 : 1, key === 'padding' ? 50 : 200)) fail('SETTINGS');
      flowchart[key] = value.flowchart[key];
    }
    if (Object.keys(flowchart).length) options.flowchart = flowchart;
  }
  if (Object.hasOwn(value, 'themeVariables')) {
    if (!record(value.themeVariables, ['fontSize'])) fail('SETTINGS');
    if (Object.hasOwn(value.themeVariables, 'fontSize')) {
      if (typeof value.themeVariables.fontSize !== 'string' || !/^(?:[89]|[12]\d|3[0-2])px$/.test(value.themeVariables.fontSize)) fail('SETTINGS');
      options.themeVariables = { fontSize: value.themeVariables.fontSize };
    }
  }
  return options;
}
function parseMermaidInput(original) {
  if (typeof original !== 'string' || original.length > 20_000 || original.split('\n').length > 500 ||
      original.split(/[^\p{L}\p{N}_]+/u).filter(Boolean).length > 600 ||
      (original.match(/-->|---|==>|-\.->|->>|-->>|<\|--|o--|\*--/g) ?? []).length > 200) fail('LIMIT');
  let source = original, options = {};
  const header = /^\s*%%\{init:\s*/.exec(source);
  if (header) {
    const end = source.indexOf('}%%', header[0].length);
    if (end < 0 || !/^(?:[ \t]*\r?\n|[ \t]*$)/.test(source.slice(end + 3))) fail('SETTINGS');
    let json;
    try { json = JSON.parse(source.slice(header[0].length, end)); } catch { fail('SETTINGS'); }
    options = layoutOptions(json);
    source = source.slice(end + 3).replace(/^[ \t]*\r?\n/, '');
  }
  if (/%%\{|^\s*---/m.test(source)) fail('SETTINGS');
  if (/<\/?[a-z!]|\b(?:href|image|icon|img|javascript|https?):|^\s*click\s|@\{|\$\$/im.test(source)) fail('UNSAFE');
  if (!/^\s*(?:%%[^\n]*\n\s*)*(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|journey|gitGraph|timeline|quadrantChart|requirementDiagram)\b/.test(source)) fail('TYPE');
  return { source, options };
}
module.exports = { CODES, parseMermaidInput };
