// Mounted transcript rows own their entire Markdown document. Keep the parsed
// tree across visits, but always bind links and actions to the current view.
const chatTrees = new Map();
const fileTreeIds = new WeakMap();
let nextTreeId = 1;
let retainedCost = 0;

function chatTreeId(tree) {
  if (!tree?.length) return 0;
  if (!fileTreeIds.has(tree)) fileTreeIds.set(tree, nextTreeId++);
  return fileTreeIds.get(tree);
}

function compileChatDocument(options, filePlugin, key) {
  const probes = new Map();
  const remarkPlugins = options.remarkPlugins.map(plugin => {
    if (!Array.isArray(plugin) || plugin[0] !== filePlugin || !plugin[1]?.pathExists) return plugin;
    const config = plugin[1];
    return [filePlugin, {...config, pathExists(arg) {
      const result = config.pathExists(arg);
      probes.set(arg, result);
      return result;
    }}];
  });
  const compile = children => compileChatTree({...options, children, remarkPlugins});
  const text = options.children;
  const plain = options.compactTables && extractPlainChatTables(text);
  let tree = compile(plain ? plain.text : text);
  const tables = new Map();
  function compact(node, html) {
    node.tagName = 'maestro-compact-table';
    node.properties = {};
    node.children = [];
    tables.set(node, html);
  }
  if (plain) {
    for (const node of tree.children) {
      if (node.tagName !== 'p' || node.children.length !== 1 || node.children[0].type !== 'text') continue;
      const html = plain.tables.get(node.children[0].value);
      if (html) compact(node, html);
    }
    // A document plugin may transform a marker. Keep the full compiler's
    // interpretation of the original text whenever substitution is ambiguous.
    if (tables.size !== plain.tables.size) {
      tables.clear();
      tree = compile(text);
    }
  }
  let nodes = 0;
  function visit(node) {
    nodes++;
    if (node.tagName === 'table' && options.compactTables) {
      const html = packParsedChatTable(node);
      if (html) compact(node, html);
    }
    if (node.children) for (const child of node.children) visit(child);
  }
  visit(tree);
  let cost = key.length * 2 + nodes * 430;
  for (const html of tables.values()) cost += html.length * 2;
  return {tree, tables, cost, lookups: [...probes]};
}

function chatDocument(options, context, fileTree, filePlugin) {
  const key = JSON.stringify(context.concat(chatTreeId(fileTree), options.compactTables)) + '\n' + options.children;
  let entry = chatTrees.get(key);
  if (entry) {
    const plugin = options.remarkPlugins.find(p => Array.isArray(p) && p[0] === filePlugin);
    chatTrees.delete(key);
    if (entry.lookups.some(([arg, value]) => plugin?.[1]?.pathExists?.(arg) !== value)) {
      retainedCost -= entry.cost;
      entry = undefined;
    } else {
      chatTrees.set(key, entry);
    }
  }
  if (!entry) {
    entry = compileChatDocument(options, filePlugin, key);
    if (entry.lookups.length <= 64 && entry.cost <= 12_000_000) {
      while (chatTrees.size && (retainedCost + entry.cost > 24_000_000 || chatTrees.size >= 24)) {
        const [oldKey, old] = chatTrees.entries().next().value;
        chatTrees.delete(oldKey);
        retainedCost -= old.cost;
      }
      chatTrees.set(key, entry);
      retainedCost += entry.cost;
    }
  }
  let components = options.components;
  if (entry.tables.size) {
    components = {...components, 'maestro-compact-table': ({node, style, children, ...props}) =>
      options.components.table({...props, 'data-maestro-compact-table': '',
        style: {...style, '--maestro-table-border': options.compactTableBorder},
        dangerouslySetInnerHTML: {__html: entry.tables.get(node)}})};
  }
  return renderChatTree(entry.tree, components);
}
