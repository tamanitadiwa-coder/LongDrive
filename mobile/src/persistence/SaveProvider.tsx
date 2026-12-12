// LongDrive — shares the save with every screen. Changes go through
// `update`, which copies, changes, stores and re-renders in one step.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { applyUnlocks, loadSave, SaveData, writeSave } from './save';

interface SaveApi {
  data: SaveData | null;
  update: (change: (d: SaveData) => void) => void;
}
const Ctx = createContext<SaveApi>({ data: null, update: () => {} });

export function SaveProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<SaveData | null>(null);
  const ref = useRef<SaveData | null>(null);
  useEffect(() => {
    let live = true;
    loadSave().then((d) => {
      if (!live) return;
      ref.current = d;
      setData(d);
    });
    return () => { live = false; };
  }, []);
  const update = useCallback((change: (d: SaveData) => void) => {
    if (!ref.current) return;
    const next: SaveData = JSON.parse(JSON.stringify(ref.current));
    change(next);
    applyUnlocks(next);
    ref.current = next;
    setData(next);
    void writeSave(next);
  }, []);
  return <Ctx.Provider value={{ data, update }}>{children}</Ctx.Provider>;
}

export const useSave = () => useContext(Ctx);
