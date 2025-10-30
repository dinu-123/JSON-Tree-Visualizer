import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  MiniMap,
  Controls,
  applyNodeChanges,
  applyEdgeChanges,
} from 'reactflow';
import 'reactflow/dist/style.css';
import html2canvas from 'html2canvas';
import './index.css';

// Sample JSON
const SAMPLE_JSON = `{
  "user": {
    "id": 1,
    "name": "John Doe",
    "address": {
      "city": "New York",
      "country": "USA"
    },
    "items": [
      { "name": "item1" },
      { "name": "item2" }
    ]
  }
}`;

/* ---------- Utilities ---------- */

// Convert array path tokens to $.a[0].b style
function pathArrayToString(pathArr) {
  if (!pathArr || pathArr.length === 0) return '$';
  let s = '$';
  for (const p of pathArr) {
    if (/^\d+$/.test(String(p))) s += `[${p}]`;
    else s += `.${p}`;
  }
  return s;
}

// parse path like $.user.address.city or user.address[0].name (returns tokens)
function parseQueryPath(path) {
  if (!path) return null;
  path = path.trim();
  if (path.startsWith('$')) path = path.slice(1);
  if (path.startsWith('.')) path = path.slice(1);
  if (!path) return [];
  const tokens = [];
  let i = 0;
  while (i < path.length) {
    if (path[i] === '.') { i++; continue; }
    if (path[i] === '[') {
      const j = path.indexOf(']', i);
      if (j === -1) return null;
      const idx = path.slice(i + 1, j);
      if (!/^-?\d+$/.test(idx)) return null;
      tokens.push(idx);
      i = j + 1;
    } else {
      let j = i;
      while (j < path.length && path[j] !== '.' && path[j] !== '[') j++;
      tokens.push(path.slice(i, j));
      i = j;
    }
  }
  return tokens;
}

/* Build nodes and edges from JSON recursively.
   Node id will be pathArrayToString([...path])
*/
function buildFlowFromJson(jsonObj) {
  const nodes = [];
  const edges = [];
  let counter = 0;
  const layout = {}; // store y positions per depth

  function pushNode(id, label, type, path, depth) {
    const x = depth * 220;
    const y = (layout[depth] || 0) * 90;
    layout[depth] = (layout[depth] || 0) + 1;
    nodes.push({
      id,
      data: { label, type, path },
      position: { x, y },
      style: nodeStyle(type, false),
      sourcePosition: 'right',
      targetPosition: 'left',
    });
  }

  function nodeStyle(type, highlighted) {
    const common = {
      padding: 10,
      borderRadius: 8,
      color: 'white',
      minWidth: 120,
      textAlign: 'center',
      boxShadow: '0 1px 6px rgba(2,6,23,0.08)',
      border: highlighted ? `3px solid var(--highlight)` : 'none',
    };
    if (type === 'object') return { ...common, background: 'var(--object)' };
    if (type === 'array') return { ...common, background: 'var(--array)' };
    return { ...common, background: 'var(--primitive)' };
  }

  function walk(value, pathArr, parentId, depth) {
    const id = pathArrayToString(pathArr);
    let type;
    if (value === null) type = 'primitive';
    else if (Array.isArray(value)) type = 'array';
    else if (typeof value === 'object') type = 'object';
    else type = 'primitive';

    // label: root label is key or 'root'
    const label = pathArr.length === 0 ? 'root' : String(pathArr[pathArr.length - 1]);
    const displayLabel = (type === 'primitive' && pathArr.length > 0) ? `${label}: ${String(value)}` : label;
    pushNode(id, displayLabel, type, pathArr, depth);

    if (parentId) {
      edges.push({ id: `e_${parentId}_${id}`, source: parentId, target: id, animated: false });
    }

    if (type === 'object') {
      const keys = Object.keys(value);
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        walk(value[key], [...pathArr, key], id, depth + 1);
      }
    } else if (type === 'array') {
      for (let i = 0; i < value.length; i++) {
        walk(value[i], [...pathArr, String(i)], id, depth + 1);
      }
    }
  }

  walk(jsonObj, [], null, 0);
  return { nodes, edges };
}

/* ---------- App Component ---------- */

export default function App() {
  const [rawJson, setRawJson] = useState(SAMPLE_JSON);
  const [jsonObj, setJsonObj] = useState(null);
  const [jsonError, setJsonError] = useState('');
  const [elements, setElements] = useState({ nodes: [], edges: [] });
  const [reactFlowInstance, setReactFlowInstance] = useState(null);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [highlightId, setHighlightId] = useState(null);
  const [darkMode, setDarkMode] = useState(false);
  const flowWrapperRef = useRef(null);

  // Parse raw JSON whenever changed
  useEffect(() => {
    try {
      const parsed = JSON.parse(rawJson);
      setJsonError('');
      setJsonObj(parsed);
    } catch (err) {
      setJsonError(err.message);
      setJsonObj(null);
    }
  }, [rawJson]);

  // Generate tree nodes & edges
  const generateTree = useCallback(() => {
    if (!jsonObj) {
      setMessage('Invalid JSON — cannot generate tree');
      return;
    }
    const { nodes, edges } = buildFlowFromJson(jsonObj);
    setElements({ nodes, edges });
    setMessage('Tree generated');
    setHighlightId(null);
    // slight delay to allow ReactFlow to mount then fit view
    setTimeout(() => {
      if (reactFlowInstance) {
        reactFlowInstance.fitView({ padding: 0.2 });
      }
    }, 120);
  }, [jsonObj, reactFlowInstance]);

  // onInit handler to capture instance
  const onInit = useCallback((rfi) => {
    setReactFlowInstance(rfi);
  }, []);

  // Search / highlight by path
  const onSearch = useCallback(() => {
    if (!elements.nodes || elements.nodes.length === 0) {
      setMessage('Generate tree first');
      return;
    }
    const tokens = parseQueryPath(query);
    if (tokens === null) {
      setMessage('Invalid path format');
      return;
    }
    const id = pathArrayToString(tokens);
    const found = elements.nodes.find(n => n.id === id);
    if (found) {
      setMessage('Match found');
      setHighlightId(found.id);
      // update style of nodes (inline)
      setElements(prev => ({
        nodes: prev.nodes.map(n => ({ ...n, style: (n.id === found.id) ? {...n.style, border: '3px solid var(--highlight)'} : {...n.style, border: 'none'} })),
        edges: prev.edges
      }));
      // center view
      if (reactFlowInstance) {
        const { x, y } = found.position;
        try {
          reactFlowInstance.setCenter(x, y, { zoom: 1.1, duration: 400 });
        } catch (e) {
          // fallback: fitView
          reactFlowInstance.fitView();
        }
      }
    } else {
      setMessage('No match found');
      setHighlightId(null);
      setElements(prev => ({ nodes: prev.nodes.map(n => ({...n, style: {...n.style, border:'none'}})), edges: prev.edges }));
    }
  }, [query, elements, reactFlowInstance]);

  // on node click -> copy path
  const onNodeClick = useCallback((event, node) => {
    const pathStr = pathArrayToString(node.data.path);
    if (navigator.clipboard) navigator.clipboard.writeText(pathStr);
    setMessage(`Copied path: ${pathStr}`);
    // highlight clicked node
    setHighlightId(node.id);
    setElements(prev => ({ nodes: prev.nodes.map(n => ({ ...n, style: (n.id === node.id) ? {...n.style, border:'3px solid var(--highlight)'} : {...n.style, border:'none'}})), edges: prev.edges }));
  }, []);

  // export current flow container to png
  const downloadImage = useCallback(async () => {
    const node = flowWrapperRef.current;
    if (!node) { setMessage('No visual to export'); return; }
    try {
      const canvas = await html2canvas(node, { backgroundColor: null });
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = 'json-tree.png';
      a.click();
    } catch (err) {
      setMessage('Export failed');
    }
  }, []);

  // Reset / clear
  const clearAll = useCallback(() => {
    setRawJson('');
    setJsonObj(null);
    setElements({ nodes: [], edges: [] });
    setMessage('Cleared');
    setHighlightId(null);
  }, []);

  // Small helper for hover tooltip content (rendered in default label; ReactFlow supports custom nodes — kept simple)
  const nodeTypes = useMemo(() => ({}), []);

  return (
    <div className="app" style={{ background: darkMode ? '#0b1220' : 'var(--bg)' }}>
      <div className="container" style={{ background: darkMode ? '#071120' : 'var(--card)', color: darkMode ? '#e6eef9' : 'var(--text)' }}>
        <div className="header">
          <div>
            <div className="title">JSON Tree Visualizer</div>
            <div style={{ fontSize: 13, color: darkMode ? '#9fb0d6' : 'var(--muted)' }}>Paste JSON on left → Generate → Search by path on right</div>
          </div>

          <div className="controls">
            <div className="switch">
              <label style={{ fontSize:13, color: darkMode ? '#dfefff' : 'var(--muted)' }}>Dark</label>
              <input type="checkbox" checked={darkMode} onChange={() => setDarkMode(d => !d)} />
            </div>
            <button className="btn small" onClick={generateTree}>Generate Tree</button>
          </div>
        </div>

        <div className="columns">
          {/* Left panel */}
          <div className="panel">
            <label className="label">Paste or type JSON data</label>
            <textarea
              className="json-input"
              value={rawJson}
              onChange={e => setRawJson(e.target.value)}
              placeholder={SAMPLE_JSON}
            />
            <div className="hrow">
              <button className="btn" onClick={generateTree}>Generate Tree</button>
              <button className="btn secondary" onClick={() => { setRawJson(SAMPLE_JSON); setMessage('Loaded sample'); }}>Load sample</button>
              <button className="btn secondary" onClick={clearAll}>Clear</button>
              <button className="btn secondary" onClick={downloadImage}>Download Image</button>
            </div>
            <div className="message" style={{ marginTop: 8 }}>
              {jsonError ? <span style={{ color: '#ef4444' }}>JSON error: {jsonError}</span> : <span>{message}</span>}
            </div>
          </div>

          {/* Right panel */}
          <div className="panel">
            <div className="right-top">
              <input className="search-input" placeholder='$.user.address.city  or  items[0].name' value={query} onChange={e => setQuery(e.target.value)} />
              <button className="btn" onClick={onSearch}>Search</button>
              <button className="btn secondary" onClick={() => { setElements({ nodes: [], edges: [] }); setMessage('Tree reset'); }}>Reset Tree</button>
            </div>

            <div className="flow-card" ref={flowWrapperRef}>
              <ReactFlowProvider>
                <ReactFlow
                  nodes={elements.nodes}
                  edges={elements.edges}
                  onInit={onInit}
                  onNodeClick={onNodeClick}
                  fitView
                  nodeTypes={nodeTypes}
                  style={{ width: '100%', height: '100%' }}
                >
                  <MiniMap
                    nodeColor={n => {
                      if (n.data?.type === 'object') return 'var(--object)';
                      if (n.data?.type === 'array') return 'var(--array)';
                      return 'var(--primitive)';
                    }}
                  />
                  <Controls />
                  <Background gap={16} />
                </ReactFlow>
              </ReactFlowProvider>
            </div>

            <div style={{ marginTop: 8, display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <div style={{ fontSize:13, color:darkMode ? '#9fb0d6' : 'var(--muted)' }}>Click a node to copy its JSON path</div>
              <div style={{ fontSize:13, color:darkMode ? '#9fb0d6' : 'var(--muted)' }}>
                Last: <span style={{ fontWeight:600 }}>{message}</span>
              </div>
            </div>

          </div>
        </div>
      </div>
    </div>
  );
}
