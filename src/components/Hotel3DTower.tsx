import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Layers, RotateCw } from 'lucide-react';
import type { Room } from '../types/pms.ts';

interface Props {
  rooms: Room[];
  onSelectFloor?: (floor: string) => void;
}

const FLOOR_META = [
  { key: 'third', label: '3rd Floor • Presidential & Suites', range: '401–416' },
  { key: 'second', label: '2nd Floor • Executive Club', range: '301–320' },
  { key: 'first', label: '1st Floor • Royal Suites', range: '201–224' },
  { key: 'ground', label: 'Ground Floor • Deluxe Heritage', range: '101–120' },
];

export function Hotel3DTower({ rooms, onSelectFloor }: Props) {
  const [rotX, setRotX] = useState(22);
  const [rotY, setRotY] = useState(-24);
  const [exploded, setExploded] = useState(true);

  return (
    <div className="card glass-card-3d" style={{ overflow: 'hidden' }}>
      <div className="card-header">
        <div>
          <h3 className="card-title"><Layers size={16} style={{ display: 'inline', marginRight: 6 }} />3D Heritage Property Isometric Stack</h3>
          <p className="card-subtitle">Interactive 3D floor-by-floor live occupancy visualizer</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setExploded(e => !e)}>
            {exploded ? 'Compact Stack' : 'Explode Floors'}
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => { setRotX(22); setRotY(-24); }}>
            <RotateCw size={13} /> Reset 3D
          </button>
        </div>
      </div>

      <div className="tower-3d-layout">
        <div className="tower-3d-stage">
          <motion.div
            className="tower-3d-rig"
            animate={{ rotateX: rotX, rotateY: rotY }}
            transition={{ type: 'spring', stiffness: 120, damping: 16 }}
            style={{ transformStyle: 'preserve-3d' }}
          >
            {FLOOR_META.map((fl, idx) => {
              const list = rooms.filter(r => r.floor === fl.key);
              const occ = list.filter(r => r.status === 'occupied').length;
              const avail = list.filter(r => r.status === 'available').length;
              const dirty = list.filter(r => r.status === 'dirty' || r.status === 'cleaning').length;
              const maint = list.filter(r => r.status === 'maintenance').length;
              const zOffset = (3 - idx) * (exploded ? 38 : 18);

              return (
                <motion.div
                  key={fl.key}
                  className="tower-floor-slab"
                  whileHover={{ scale: 1.04, translateZ: zOffset + 12 }}
                  style={{ transform: `translateZ(${zOffset}px)` }}
                  onClick={() => onSelectFloor?.(fl.key)}
                >
                  <div className="slab-header">
                    <strong>{fl.label}</strong>
                    <span className="badge-tag">{fl.range}</span>
                  </div>
                  <div className="slab-metrics">
                    <span className="slab-dot occ">{occ} Occ</span>
                    <span className="slab-dot avail">{avail} Free</span>
                    <span className="slab-dot dirty">{dirty} HK</span>
                    <span className="slab-dot ooo">{maint} OOO</span>
                  </div>
                </motion.div>
              );
            })}
          </motion.div>
        </div>

        <div className="tower-3d-controls">
          <div className="form-group">
            <label className="form-label">3D Pitch (Tilt X: {rotX}°)</label>
            <input type="range" min={-15} max={55} value={rotX} onChange={e => setRotX(Number(e.target.value))} />
          </div>
          <div className="form-group">
            <label className="form-label">3D Yaw (Rotate Y: {rotY}°)</label>
            <input type="range" min={-60} max={60} value={rotY} onChange={e => setRotY(Number(e.target.value))} />
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
            Click any 3D floor slab to filter the Live Room Rack below by that floor.
          </div>
        </div>
      </div>
    </div>
  );
}
