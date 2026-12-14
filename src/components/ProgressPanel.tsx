import { useMemo } from 'react';
import { deriveSceneExtractorAgentSteps } from '../lib/agentRuntime';
import type { JobProgressEvent, JobStage } from '../types/extraction';
import { AgentRuntimePanel } from './AgentRuntimePanel';

interface ProgressPanelProps {
  event: JobProgressEvent;
  onCancel: () => void;
}

const STAGE_LABELS: Record<JobStage, string> = {
  queued: 'Preparing extraction job',
  acquiring: 'Acquiring source stream',
  probing: 'Inspecting video resolution',
  analyzing: 'Scanning frames for UI changes',
  selecting: 'Filtering presenters and duplicates',
  extracting: 'Capturing native-resolution PNGs',
  understanding: 'Detecting titles and visual focus',
  voicing: 'Synthesizing local neural voice-over',
  animating: 'Rendering motion graphics MP4',
  clipping: 'Cutting individual MP4 segments',
  cleaning: 'Cleaning temporary workspace files',
  completed: 'Completed',
  failed: 'Stopped',
};

export function ProgressPanel({ event, onCancel }: ProgressPanelProps) {
  const pct = Math.max(2, Math.min(100, event.progress));
  const steps = useMemo(() => deriveSceneExtractorAgentSteps(event), [event]);

  const panelStatus =
    event.stage === 'completed'
      ? 'completed'
      : event.stage === 'failed'
        ? 'failed'
        : 'running';

  return (
    <AgentRuntimePanel
      agentName="Scene & Motion Pipeline Agent"
      headline={STAGE_LABELS[event.stage]}
      substatus={event.message}
      progress={pct}
      startedAt={event.startedAt}
      status={panelStatus}
      steps={steps}
      logs={event.logs}
      onCancel={onCancel}
      testId="scene-extractor-runtime"
    />
  );
}
