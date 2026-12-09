import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import ForceGraph3D, { type ForceGraph3DInstance } from "3d-force-graph";
import * as THREE from "three";
import type { MemoryEdge, MemoryNode, ThemeMode } from "@/types";

export interface MemoryGraphCanvasHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fitView: () => void;
  focusNode: (nodeId: string) => void;
}

interface GraphNodeObj {
  id: string;
  data: MemoryNode;
  color: string;
  baseSize: number;
  x?: number;
  y?: number;
  z?: number;
}

interface GraphLinkObj {
  id: string;
  source: string | GraphNodeObj;
  target: string | GraphNodeObj;
  linkType: string;
  weight: number;
  entityName: string;
}

interface MemoryGraphCanvasProps {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  selectedId: string | null;
  searchMatchedIds: Set<string> | null;
  theme: ThemeMode;
  paused: boolean;
  onSelectNode: (nodeId: string | null) => void;
}

// Celestial deep-space star palette (luminous additive colors)
export function getNodeColor(node: MemoryNode, _theme?: ThemeMode): string {
  if (node.state === "invalidated") return "#647087";
  if (node.factType === "observation") return "#ffd17a"; // warm starlight gold
  if (node.factType === "experience") return "#d39bff"; // nebula violet
  return "#6bb8ff"; // celestial ice blue
}

export function getEdgeStyle(linkType: string, _theme?: ThemeMode): { color: string; dash: number[] } {
  switch (linkType) {
    case "derived":
      return { color: "#ffd17a", dash: [] };
    case "caused_by":
      return { color: "#ff7ea8", dash: [4, 4] };
    case "entity":
      return { color: "#6bb8ff", dash: [] };
    case "semantic":
      return { color: "#c994ff", dash: [] };
    case "temporal":
      return { color: "#5eead4", dash: [2, 4] };
    default:
      return { color: "#94a3b8", dash: [] };
  }
}

const FACT_LABEL_SHORT: Record<string, string> = {
  observation: "提炼结论",
  world: "客观事实",
  experience: "经历记录",
};

// Procedural glowing star sprite textures (no harsh plastic circles!)
function createStarTexture(withFlare: boolean): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;

  // Soft outer nebula bloom
  const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
  grad.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
  grad.addColorStop(0.14, "rgba(255, 255, 255, 0.92)");
  grad.addColorStop(0.32, "rgba(255, 255, 255, 0.36)");
  grad.addColorStop(0.62, "rgba(255, 255, 255, 0.08)");
  grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle 4-point diffraction spikes for major stars (observations)
  if (withFlare) {
    ctx.save();
    ctx.translate(c, c);
    for (let rot = 0; rot < 2; rot++) {
      ctx.rotate((rot * Math.PI) / 2);
      const spike = ctx.createLinearGradient(-c * 0.88, 0, c * 0.88, 0);
      spike.addColorStop(0, "rgba(255,255,255,0)");
      spike.addColorStop(0.42, "rgba(255,255,255,0.22)");
      spike.addColorStop(0.5, "rgba(255,255,255,0.85)");
      spike.addColorStop(0.58, "rgba(255,255,255,0.22)");
      spike.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = spike;
      ctx.fillRect(-c * 0.88, -1.2, c * 1.76, 2.4);
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// Create distant 3D cosmic dust starfield for real depth parallax
function createBackgroundStarfield(): THREE.Points {
  const count = 1200;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const palette = [
    new THREE.Color("#dbeafe"),
    new THREE.Color("#fef3c7"),
    new THREE.Color("#e9d5ff"),
    new THREE.Color("#93c5fd"),
  ];

  for (let i = 0; i < count; i++) {
    // Distribute in a wide hollow sphere around the galaxy
    const r = 650 + Math.random() * 1450;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    positions[i * 3 + 2] = r * Math.cos(phi);

    const col = palette[i % palette.length];
    const brightness = 0.35 + Math.random() * 0.65;
    colors[i * 3] = col.r * brightness;
    colors[i * 3 + 1] = col.g * brightness;
    colors[i * 3 + 2] = col.b * brightness;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 2.2,
    vertexColors: true,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  return new THREE.Points(geom, mat);
}

function getEndpointId(endpoint: string | GraphNodeObj): string {
  return typeof endpoint === "string" ? endpoint : endpoint.id;
}

export const MemoryGraphCanvas = forwardRef<MemoryGraphCanvasHandle, MemoryGraphCanvasProps>(
  function MemoryGraphCanvas(
    { nodes, edges, selectedId, searchMatchedIds, paused, onSelectNode },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const graphRef = useRef<ForceGraph3DInstance | null>(null);
    const starfieldRef = useRef<THREE.Points | null>(null);
    const texturesRef = useRef<{ soft: THREE.CanvasTexture; flare: THREE.CanvasTexture } | null>(null);
    const spriteMapRef = useRef<Map<string, THREE.Sprite>>(new Map());
    const graphNodesRef = useRef<Map<string, GraphNodeObj>>(new Map());
    const adjacencyRef = useRef<Map<string, Set<string>>>(new Map());

    // Hover state for crisp floating glass tooltip (zero clutter when idle!)
    const [hoveredNode, setHoveredNode] = useState<MemoryNode | null>(null);
    const [pointerPos, setPointerPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const hoveredIdRef = useRef<string | null>(null);

    const selectedIdRef = useRef<string | null>(selectedId);
    selectedIdRef.current = selectedId;
    const searchMatchedRef = useRef<Set<string> | null>(searchMatchedIds);
    searchMatchedRef.current = searchMatchedIds;
    const pausedRef = useRef<boolean>(paused);
    pausedRef.current = paused;
    const onSelectRef = useRef(onSelectNode);
    onSelectRef.current = onSelectNode;

    // Auto-orbit gently when user hasn't interacted recently
    const userInteractingRef = useRef(false);
    const orbitAngleRef = useRef(0);

    // Refresh visual dimming / highlighting across all sprites & links
    const updateHighlights = () => {
      const graph = graphRef.current;
      if (!graph) return;
      const focusId = hoveredIdRef.current || selectedIdRef.current;
      const neighbors = focusId ? adjacencyRef.current.get(focusId) : null;
      const searchSet = searchMatchedRef.current;

      for (const [id, sprite] of spriteMapRef.current.entries()) {
        const nodeObj = graphNodesRef.current.get(id);
        if (!nodeObj) continue;
        const mat = sprite.material as THREE.SpriteMaterial;
        const isFocus = id === focusId;
        const isSelected = id === selectedIdRef.current;
        const isNeighbor = neighbors ? neighbors.has(id) : false;
        const isMatch = searchSet ? searchSet.has(id) : false;
        const isInvalidated = nodeObj.data.state === "invalidated";

        let opacity = isInvalidated ? 0.35 : 0.92;
        let scaleMul = 1;

        if (focusId) {
          if (isFocus || isSelected) {
            opacity = 1.0;
            scaleMul = 1.65;
          } else if (isNeighbor) {
            opacity = 0.95;
            scaleMul = 1.2;
          } else {
            opacity = 0.14;
            scaleMul = 0.82;
          }
        } else if (searchSet) {
          if (isMatch) {
            opacity = 1.0;
            scaleMul = 1.55;
          } else {
            opacity = 0.14;
            scaleMul = 0.8;
          }
        }

        mat.opacity = opacity;
        const s = nodeObj.baseSize * scaleMul;
        sprite.scale.set(s, s, 1);
      }

      // Trigger link visual refresh cleanly
      graph
        .linkColor(graph.linkColor())
        .linkWidth(graph.linkWidth())
        .linkDirectionalParticles(graph.linkDirectionalParticles());
    };

    const focusNode = (nodeId: string) => {
      const graph = graphRef.current;
      const node = graphNodesRef.current.get(nodeId);
      if (!graph || !node || node.x === undefined || node.y === undefined || node.z === undefined) return;
      userInteractingRef.current = true;
      const distance = 135;
      const distRatio = 1 + distance / (Math.hypot(node.x, node.y, node.z) || 1);
      graph.cameraPosition(
        { x: node.x * distRatio, y: node.y * distRatio, z: node.z * distRatio },
        { x: node.x, y: node.y, z: node.z },
        900
      );
    };

    const zoomBy = (factor: number) => {
      const graph = graphRef.current;
      if (!graph) return;
      userInteractingRef.current = true;
      const pos = graph.cameraPosition();
      graph.cameraPosition(
        { x: pos.x * factor, y: pos.y * factor, z: pos.z * factor },
        undefined,
        350
      );
    };

    const fitView = () => {
      const graph = graphRef.current;
      if (!graph) return;
      graph.zoomToFit(700, 60);
    };

    useImperativeHandle(ref, () => ({
      zoomIn: () => zoomBy(0.72),
      zoomOut: () => zoomBy(1.38),
      fitView,
      focusNode,
    }));

    // Initialize 3D ForceGraph once
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const softTex = createStarTexture(false);
      const flareTex = createStarTexture(true);
      texturesRef.current = { soft: softTex, flare: flareTex };

      const graph = new ForceGraph3D(el, {
        controlType: "orbit",
        rendererConfig: { antialias: true, alpha: true, powerPreference: "high-performance" },
      });

      graph
        .backgroundColor("rgba(0,0,0,0)")
        .showNavInfo(false)
        .nodeLabel(() => "") // disable ugly native HTML tooltip; we render our own glass HUD
        .nodeThreeObject((obj: object) => {
          const n = obj as GraphNodeObj;
          const isMajor = n.data.factType === "observation" && n.data.degree >= 3;
          const mat = new THREE.SpriteMaterial({
            map: isMajor ? flareTex : softTex,
            color: new THREE.Color(n.color),
            transparent: true,
            opacity: n.data.state === "invalidated" ? 0.35 : 0.92,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          });
          const sprite = new THREE.Sprite(mat);
          sprite.scale.set(n.baseSize, n.baseSize, 1);
          spriteMapRef.current.set(n.id, sprite);
          return sprite;
        })
        .linkColor((linkObj: object) => {
          const l = linkObj as GraphLinkObj;
          const focusId = hoveredIdRef.current || selectedIdRef.current;
          const sId = getEndpointId(l.source);
          const tId = getEndpointId(l.target);
          const style = getEdgeStyle(l.linkType);
          if (focusId) {
            if (sId === focusId || tId === focusId) {
              return style.color;
            }
            return "rgba(120, 145, 200, 0.04)";
          }
          return "rgba(148, 178, 255, 0.16)";
        })
        .linkWidth((linkObj: object) => {
          const l = linkObj as GraphLinkObj;
          const focusId = hoveredIdRef.current || selectedIdRef.current;
          if (!focusId) return 0.35;
          const sId = getEndpointId(l.source);
          const tId = getEndpointId(l.target);
          return sId === focusId || tId === focusId ? 1.35 : 0.2;
        })
        .linkOpacity(0.85)
        .linkDirectionalParticles((linkObj: object) => {
          const l = linkObj as GraphLinkObj;
          const focusId = hoveredIdRef.current || selectedIdRef.current;
          if (!focusId || pausedRef.current) return 0;
          const sId = getEndpointId(l.source);
          const tId = getEndpointId(l.target);
          return sId === focusId || tId === focusId ? 3 : 0;
        })
        .linkDirectionalParticleWidth(1.8)
        .linkDirectionalParticleSpeed(0.006)
        .linkDirectionalParticleColor((linkObj: object) => {
          const l = linkObj as GraphLinkObj;
          return getEdgeStyle(l.linkType).color;
        })
        .d3VelocityDecay(0.32)
        .cooldownTicks(140)
        .onNodeHover((obj: object | null) => {
          const n = obj as GraphNodeObj | null;
          const nextId = n ? n.id : null;
          if (nextId !== hoveredIdRef.current) {
            hoveredIdRef.current = nextId;
            setHoveredNode(n ? n.data : null);
            el.style.cursor = n ? "pointer" : "grab";
            updateHighlights();
          }
        })
        .onNodeClick((obj: object) => {
          const n = obj as GraphNodeObj;
          if (!n) return;
          userInteractingRef.current = true;
          onSelectRef.current(n.id);
          focusNode(n.id);
        })
        .onBackgroundClick(() => {
          onSelectRef.current(null);
        });

      // Space out the constellation nicely so it feels like a real galaxy, not a tight ball
      const chargeForce = graph.d3Force("charge") as { strength?: (v: number) => void } | undefined;
      chargeForce?.strength?.(-165);
      const linkForce = graph.d3Force("link") as { distance?: (fn: (l: GraphLinkObj) => number) => void } | undefined;
      linkForce?.distance?.((l: GraphLinkObj) =>
        l.linkType === "derived" ? 42 : l.linkType === "caused_by" ? 55 : 78
      );

      // Add distant cosmic starfield to scene
      const starfield = createBackgroundStarfield();
      graph.scene().add(starfield);
      starfieldRef.current = starfield;

      // Initial camera distance
      graph.cameraPosition({ x: 0, y: 60, z: 420 });
      graphRef.current = graph;

      // Resize observer
      const updateSize = () => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          graph.width(rect.width).height(rect.height);
        }
      };
      updateSize();
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);

      // Gentle ambient rotation of starfield & camera orbit when idle
      let rafId = 0;
      const tickAmbient = () => {
        if (!pausedRef.current) {
          if (starfieldRef.current) {
            starfieldRef.current.rotation.y += 0.00022;
            starfieldRef.current.rotation.x += 0.00006;
          }
          if (!userInteractingRef.current && !selectedIdRef.current && !hoveredIdRef.current) {
            orbitAngleRef.current += 0.0012;
            const cam = graph.cameraPosition();
            const radius = Math.hypot(cam.x, cam.z) || 420;
            graph.cameraPosition({
              x: radius * Math.sin(orbitAngleRef.current),
              y: cam.y,
              z: radius * Math.cos(orbitAngleRef.current),
            });
          }
        }
        rafId = requestAnimationFrame(tickAmbient);
      };
      rafId = requestAnimationFrame(tickAmbient);

      const stopAutoOrbit = () => {
        userInteractingRef.current = true;
      };
      el.addEventListener("pointerdown", stopAutoOrbit, { passive: true });
      el.addEventListener("wheel", stopAutoOrbit, { passive: true });

      return () => {
        cancelAnimationFrame(rafId);
        ro.disconnect();
        el.removeEventListener("pointerdown", stopAutoOrbit);
        el.removeEventListener("wheel", stopAutoOrbit);
        softTex.dispose();
        flareTex.dispose();
        starfield.geometry.dispose();
        (starfield.material as THREE.Material).dispose();
        graph._destructor();
        graphRef.current = null;
        spriteMapRef.current.clear();
      };
    }, []);

    // Update graph data when nodes/edges change
    useEffect(() => {
      const graph = graphRef.current;
      if (!graph) return;

      const prevNodes = graphNodesRef.current;
      const nextNodeMap = new Map<string, GraphNodeObj>();
      const nextNodes: GraphNodeObj[] = [];

      for (const n of nodes) {
        const prev = prevNodes.get(n.id);
        // Dramatic star hierarchy: core observations are luminous suns, peripheral facts are tiny star dust
        const isObs = n.factType === "observation";
        const baseSize = isObs
          ? 14 + Math.min(18, Math.log2(n.degree + 1) * 4.5)
          : 7.5 + Math.min(11, Math.log2(n.degree + 1) * 2.8);

        const obj: GraphNodeObj = {
          id: n.id,
          data: n,
          color: getNodeColor(n),
          baseSize,
          ...(prev && prev.x !== undefined ? { x: prev.x, y: prev.y, z: prev.z } : {}),
        };
        nextNodes.push(obj);
        nextNodeMap.set(n.id, obj);
      }

      const adj = new Map<string, Set<string>>();
      const addAdj = (a: string, b: string) => {
        let s = adj.get(a);
        if (!s) {
          s = new Set();
          adj.set(a, s);
        }
        s.add(b);
      };

      const nextLinks: GraphLinkObj[] = [];
      for (const e of edges) {
        if (!nextNodeMap.has(e.source) || !nextNodeMap.has(e.target) || e.source === e.target) continue;
        nextLinks.push({
          id: e.id,
          source: e.source,
          target: e.target,
          linkType: e.linkType,
          weight: e.weight,
          entityName: e.entityName,
        });
        addAdj(e.source, e.target);
        addAdj(e.target, e.source);
      }

      spriteMapRef.current.clear();
      graphNodesRef.current = nextNodeMap;
      adjacencyRef.current = adj;

      graph.graphData({ nodes: nextNodes, links: nextLinks });
      window.setTimeout(updateHighlights, 50);
    }, [nodes, edges]);

    // Sync selection / search / pause changes
    useEffect(() => {
      updateHighlights();
    }, [selectedId, searchMatchedIds, paused]);

    // Sync physics pause
    useEffect(() => {
      const graph = graphRef.current;
      if (!graph) return;
      if (paused) graph.pauseAnimation();
      else graph.resumeAnimation();
    }, [paused]);

    return (
      <div
        className="relative h-full w-full overflow-hidden select-none"
        style={{
          background:
            "radial-gradient(ellipse 80% 70% at 50% 45%, #111936 0%, #070b18 55%, #03050c 100%)",
        }}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setPointerPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
        }}
      >
        <div ref={containerRef} className="h-full w-full" />

        {/* Subtle Cosmic Glass Tooltip — ONLY appears when hovering a star */}
        {hoveredNode && (
          <div
            className="pointer-events-none absolute z-30 max-w-[300px] rounded-[14px] border border-white/12 bg-[#0c1124]/88 px-3.5 py-2.5 text-left shadow-2xl backdrop-blur-xl transition-opacity duration-150"
            style={{
              left: Math.min(
                Math.max(16, pointerPos.x + 16),
                (containerRef.current?.clientWidth || 800) - 316
              ),
              top: Math.max(16, pointerPos.y - 72),
            }}
          >
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor: getNodeColor(hoveredNode),
                  boxShadow: `0 0 8px ${getNodeColor(hoveredNode)}`,
                }}
              />
              <span>{FACT_LABEL_SHORT[hoveredNode.factType] || hoveredNode.factType}</span>
              <span>·</span>
              <span>{hoveredNode.degree} 条星轨关联</span>
              {hoveredNode.state === "invalidated" && (
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300">
                  已作废
                </span>
              )}
            </div>
            <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed font-medium text-slate-100">
              {hoveredNode.text}
            </p>
          </div>
        )}
      </div>
    );
  }
);
