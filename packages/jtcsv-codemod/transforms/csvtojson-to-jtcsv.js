/**
 * Migrate only direct csv(staticOptions).fromString/fromFile Promise flows.
 * Validate the whole file before rewriting imports; stream/event contracts and
 * unsupported options must keep their original csvtojson binding and calls.
 */
module.exports = function transformer(file, api) {
  const j = api.jscodeshift;
  const root = j(file.source);
  const bindings = [];
  const calls = [];
  const reasons = new Set();
  let foundCsv = false;

  root.find(j.ImportDeclaration, { source: { value: 'csvtojson' } }).forEach((p) => {
    foundCsv = true;
    if (p.node.importKind === 'type' || p.node.specifiers.length !== 1 ||
        p.node.specifiers[0].type !== 'ImportDefaultSpecifier') {
      reasons.add('named, namespace, type or side-effect imports require manual migration');
      return;
    }
    bindings.push({ path: p, id: p.node.specifiers[0].local, esm: true });
  });
  root.find(j.CallExpression, {
    callee: { type: 'Identifier', name: 'require' },
    arguments: [{ value: 'csvtojson' }],
  }).forEach((p) => {
    foundCsv = true;
    const parent = p.parent.node;
    if (p.node.arguments.length !== 1 || parent.type !== 'VariableDeclarator' ||
        parent.init !== p.node || parent.id.type !== 'Identifier' || p.scope.lookup('require')) {
      reasons.add('indirect, destructured or shadowed require requires manual migration');
      return;
    }
    bindings.push({ path: p.parent, id: parent.id, esm: false });
  });
  if (!foundCsv) return null;
  if (bindings.length !== 1) reasons.add('exactly one default import or direct require is required');

  if (bindings.length === 1) {
    const binding = bindings[0];
    if (root.find(j.JSXIdentifier, { name: binding.id.name }).size()) {
      reasons.add('JSX references require manual migration');
    }
    root.find(j.Identifier, { name: binding.id.name }).forEach((p) => {
      if (p.node === binding.id) return;
      const constructor = p.parent;
      if (constructor.node.type !== 'CallExpression' || constructor.node.callee !== p.node ||
          constructor.node.optional || constructor.node.typeParameters || constructor.node.typeArguments) {
        reasons.add('aliases, shadowed bindings or other csvtojson references require manual migration');
        return;
      }
      const member = constructor.parent;
      const from = member.parent;
      if (member.node.type !== 'MemberExpression' || member.node.object !== constructor.node ||
          member.node.computed || member.node.optional ||
          !['fromString', 'fromFile'].includes(member.node.property.name) ||
          from.node.type !== 'CallExpression' || from.node.callee !== member.node || from.node.optional ||
          from.node.typeParameters || from.node.typeArguments ||
          from.node.arguments.length !== 1 || from.node.arguments[0].type === 'SpreadElement') {
        reasons.add('only direct fromString/fromFile calls with one argument are supported');
        return;
      }
      let tail = from;
      while (['MemberExpression', 'OptionalMemberExpression'].includes(tail.parent.node.type) &&
          tail.parent.node.object === tail.node) {
        const nextMember = tail.parent;
        const next = nextMember.parent;
        const method = nextMember.node.property.name;
        if (nextMember.node.computed || nextMember.node.optional ||
            !['then', 'catch', 'finally'].includes(method) || next.node.type !== 'CallExpression' ||
            next.node.callee !== nextMember.node || next.node.optional ||
            next.node.typeParameters || next.node.typeArguments ||
            next.node.arguments.length > (method === 'then' ? 2 : 1) ||
            next.node.arguments.some((arg) => arg.type === 'SpreadElement')) {
          reasons.add('only normal then/catch/finally Promise tails are supported; streams and events require manual migration');
          break;
        }
        tail = next;
      }
      const args = constructor.node.arguments;
      const properties = [];
      if (args.length > 1 || (args[0] && args[0].type !== 'ObjectExpression')) {
        reasons.add('constructor options must be one static object literal');
      } else {
        const keys = new Set();
        for (const prop of args[0] ? args[0].properties : []) {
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
          if (key === 'delimiter' && literal && typeof value === 'string' &&
              value.length === 1 && !/[\r\n"]/.test(value)) {
            properties.push(j.property('init', j.identifier('delimiter'), prop.value));
          } else if (key === 'trim' && literal && typeof value === 'boolean') {
            properties.push(j.property('init', j.identifier('trim'), prop.value));
          } else if (key === 'noheader' && literal && value === false) {
            properties.push(j.property('init', j.identifier('hasHeaders'), j.literal(true)));
          } else if (key === 'checkType' && literal && value === false) {
            properties.push(j.property('init', j.identifier('parseNumbers'), j.literal(false)));
            properties.push(j.property('init', j.identifier('parseBooleans'), j.literal(false)));
          } else {
            const label = typeof key === 'string' && /^[a-zA-Z_$][\w$]*$/.test(key) ? key : '<non-identifier key>';
            reasons.add(`unsupported or non-static option: ${label}`);
          }
        }
      }
      calls.push({ path: from, properties,
        exported: member.node.property.name === 'fromString' ? 'csvToJsonAsync' : 'readCsvAsJson' });
    });
  }

  if (!calls.length) reasons.add('no supported direct calls found');
  if (reasons.size) {
    const marker = '// TODO(jtcsv-codemod): skipped file; ';
    if (file.source.includes(marker)) return null;
    const note = `${marker}${[...reasons].join('; ')}. Original csvtojson import and calls preserved.\n`;
    const hashbang = /^(#![^\r\n]*(?:\r?\n|$))/.exec(file.source);
    return hashbang ? hashbang[0] + note + file.source.slice(hashbang[0].length) : note + file.source;
  }

  const names = new Map();
  for (const { exported } of calls) {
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
    const args = [call.path.node.arguments[0]];
    if (call.properties.length) args.push(j.objectExpression(call.properties));
    call.path.replace(j.callExpression(j.identifier(names.get(call.exported)), args));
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
