import React from 'react';
import { applyUpdate, useAppUpdate } from './appUpdate.js';

export default function UpdateButton() {
  const hasUpdate = useAppUpdate();
  if (!hasUpdate) return null;
  return (
    <button type="button" className="update-btn" onClick={applyUpdate}>
      有新版本 · 點此更新
    </button>
  );
}
