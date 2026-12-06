/**
 * Conservative Papa Parse migration. Validate the entire file before changing
 * imports: a skipped call must never be stranded without its Papa binding.
 * Only direct parse(..., { header: true }).data and unparse(...) calls qualify.
 */
module.exports = function transformer(file, api) {
  const j = api.jscodeshift;
  const root = j(file.source);
  const bindings = [];
  const reasons = new Set();
  const calls = [];
  let foundPapa = false;

  root.find(j.ImportDeclaration, { source: { value: 'papaparse' } }).forEach((p) => {
    foundPapa = true;
    if (p.node.specifiers.length !== 1 || p.node.specifiers[0].type !== 'ImportDefaultSpecifier') {
      reasons.add('named, namespace or side-effect imports require manual migration');
      return;
    }
    bindings.push({ path: p, id: p.node.specifiers[0].local, esm: true });
  });
  root.find(j.CallExpression, {
    callee: { type: 'Identifier', name: 'require' },
    arguments: [{ value: 'papaparse' }],
  }).forEach((p) => {
    foundPapa = true;
    const parent = p.parent.node;
    if (p.node.arguments.length !== 1 || parent.type !== 'VariableDeclarator' ||
        parent.init !== p.node || parent.id.type !== 'Identifier' || p.scope.lookup('require')) {
      reasons.add('indirect, destructured or shadowed require requires manual migration');
      return;
    }
    bindings.push({ path: p.parent, id: parent.id, esm: false });
  });
  if (!foundPapa) return null;
  if (bindings.length !== 1) reasons.add('exactly one default import or direct require is required');

  if (bindings.length === 1) {
    const binding = bindings[0];
    if (root.find(j.JSXIdentifier, { name: binding.id.name }).size()) {
      reasons.add('JSX references require manual migration');
    }
    root.find(j.Identifier, { name: binding.id.name }).forEach((p) => {
      if (p.node === binding.id) return;
      const member = p.parent.node;
      const callPath = p.parent.parent;
      if (member.type !== 'MemberExpression' || member.object !== p.node || member.computed ||
          !['parse', 'unparse'].includes(member.property.name) ||
          callPath.node.type !== 'CallExpression' || callPath.node.callee !== member ||
          callPath.node.optional || member.optional) {
        reasons.add('aliases, shadowed bindings or other Papa members require manual migration');
        return;
      }
      calls.push({ path: callPath, method: member.property.name });
    });
  }

  for (const call of calls) {
    const args = call.path.node.arguments;
    if (args.length < 1 || args.length > 2 || args.some((arg) => arg.type === 'SpreadElement')) {
      reasons.add('spread or unexpected call arguments require manual migration');
      continue;
    }
    const options = args[1];
    const properties = [];
    const keys = new Set();
    let hasHeaders = false;
    if (options && options.type !== 'ObjectExpression') {
      reasons.add('options must be a static object literal');
      continue;
    }
    for (const prop of options ? options.properties : []) {
      if (!['Property', 'ObjectProperty'].includes(prop.type) || prop.computed || prop.method ||
          (prop.kind && prop.kind !== 'init')) {
        reasons.add('computed, spread or method options require manual migration');
        continue;
      }
      const key = prop.key.type === 'Identifier' ? prop.key.name : prop.key.value;
      const value = prop.value.value;
      const literal = ['Literal', 'BooleanLiteral', 'StringLiteral'].includes(prop.value.type);
      if (keys.has(key)) reasons.add('duplicate options require manual migration');
      keys.add(key);
      if (key === 'header' && literal && typeof value === 'boolean') {
        hasHeaders = value;
        properties.push(j.property('init', j.identifier(call.method === 'parse' ? 'hasHeaders' : 'includeHeaders'), prop.value));
      } else if (key === 'dynamicTyping' && call.method === 'parse' && literal && value === false) {
        properties.push(j.property('init', j.identifier('parseNumbers'), prop.value));
      } else if (key === 'delimiter' && literal && typeof value === 'string' &&
          value.length === 1 && !/[\r\n"]/.test(value)) {
        properties.push(j.property('init', j.identifier('delimiter'), prop.value));
      } else {
        const label = typeof key === 'string' && /^[a-zA-Z_$][\w$]*$/.test(key) ? key : '<non-identifier key>';
        reasons.add(`unsupported or non-static option: ${label}`);
      }
    }
    if (call.method === 'parse') {
      const parent = call.path.parent.node;
      if (!hasHeaders) reasons.add('parse requires explicit header: true; array rows are not equivalent');
      if (parent.type !== 'MemberExpression' || parent.object !== call.path.node ||
          parent.computed || parent.optional || parent.property.name !== 'data') {
        reasons.add('parse result envelopes require manual migration; only direct .data is supported');
      } else {
        let target = call.path.parent;
        while (target.parent && ['Property', 'ObjectProperty', 'ObjectPattern', 'ArrayPattern', 'RestElement']
          .includes(target.parent.node.type)) target = target.parent;
        const owner = target.parent.node;
        if ((['AssignmentExpression', 'ForOfStatement', 'ForInStatement'].includes(owner.type) &&
            owner.left === target.node) || ['UpdateExpression', 'UnaryExpression'].includes(owner.type)) {
          reasons.add('writes to parse results require manual migration');
        }
      }
      // Papa preserves whitespace; jtcsv trims it unless explicitly disabled.
      properties.push(j.property('init', j.identifier('trim'), j.literal(false)));
    }
    call.properties = properties;
  }

  if (!calls.length) reasons.add('no supported direct calls found');
  if (reasons.size) {
    const marker = '// TODO(jtcsv-codemod): skipped file; ';
    if (file.source.includes(marker)) return null;
    const note = `${marker}${[...reasons].join('; ')}. Original Papa import and calls preserved.\n`;
    // Keep an executable script's hashbang on its required first line.
    const hashbang = /^(#![^\r\n]*(?:\r?\n|$))/.exec(file.source);
    return hashbang ? hashbang[0] + note + file.source.slice(hashbang[0].length) : note + file.source;
  }

  const names = new Map();
  for (const call of calls) {
    const exported = call.method === 'parse' ? 'csvToJson' : 'jsonToCsv';
    if (!names.has(exported)) {
      let local = exported;
      let suffix = 1;
      while (root.find(j.Identifier, { name: local }).size()) {
        local = `jtcsv${exported[0].toUpperCase()}${exported.slice(1)}${suffix++}`;
      }
      names.set(exported, local);
    }
  }
  for (const call of [...calls].reverse()) {
    const exported = call.method === 'parse' ? 'csvToJson' : 'jsonToCsv';
    const args = [call.path.node.arguments[0]];
    if (call.properties.length) args.push(j.objectExpression(call.properties));
    const replacement = j.callExpression(j.identifier(names.get(exported)), args);
    if (call.method === 'parse') call.path.parent.replace(replacement);
    else call.path.replace(replacement);
  }
  const binding = bindings[0];
  if (binding.esm) {
    const replacement = j.importDeclaration([...names].map(([exported, local]) =>
      j.importSpecifier(j.identifier(exported), j.identifier(local))), j.literal('jtcsv'));
    replacement.comments = binding.path.node.comments;
    binding.path.replace(replacement);
  } else {
    binding.path.node.id = j.objectPattern([...names].map(([exported, local]) =>
      j.property.from({ kind: 'init', shorthand: exported === local,
        key: j.identifier(exported), value: j.identifier(local) })));
    binding.path.node.init = j.callExpression(j.identifier('require'), [j.literal('jtcsv')]);
  }
  return root.toSource({ quote: 'single', reuseWhitespace: true });
};

module.exports.parser = 'tsx';
