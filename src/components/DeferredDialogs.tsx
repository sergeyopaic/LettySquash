import { ModalFocusOrigin, getModalOpener } from './modalFocusContext';
import React, { Component, Suspense, lazy } from 'react';
import { ModalOverlay } from './ModalOverlay';

class PanelBoundary extends Component<{ onClose: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  private opener = getModalOpener();
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    const content = this.state.failed ? <ModalOverlay label="Panel unavailable" onClose={this.props.onClose} className="fixed inset-0 z-[90] bg-slate-950/70 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-6 max-w-sm space-y-4">
        <p role="alert">This panel could not load. Your match is safe. Reconnect and reload Letty after saving or finishing the match.</p>
        <button onClick={this.props.onClose} className="bg-slate-900 text-white rounded-xl px-5 py-3">Close</button>
      </div>
    </ModalOverlay> : this.props.children;
    return <ModalFocusOrigin.Provider value={this.opener}>{content}</ModalFocusOrigin.Provider>;
  }
}

const PendingPanel = ({ onClose }: { onClose: () => void }) => <ModalOverlay label="Loading panel" onClose={onClose} className="fixed inset-0 z-[90] bg-slate-950/70 flex items-center justify-center p-4">
  <div className="bg-white rounded-3xl p-6 space-y-4">
    <p role="status">Opening panel…</p>
    <button onClick={onClose} className="bg-slate-900 text-white rounded-xl px-5 py-3">Cancel</button>
  </div>
</ModalOverlay>;

const LazyNewCompetitionModal = lazy(() => import('./NewCompetitionModal').then(module => ({ default: module.NewCompetitionModal })));
export const NewCompetitionModal = (props: React.ComponentProps<typeof LazyNewCompetitionModal>) => props.isOpen ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyNewCompetitionModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyCompetitionsListModal = lazy(() => import('./CompetitionsListModal').then(module => ({ default: module.CompetitionsListModal })));
export const CompetitionsListModal = (props: React.ComponentProps<typeof LazyCompetitionsListModal>) => props.isOpen ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyCompetitionsListModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyCompetitionDetailModal = lazy(() => import('./CompetitionDetailModal').then(module => ({ default: module.CompetitionDetailModal })));
export const CompetitionDetailModal = (props: React.ComponentProps<typeof LazyCompetitionDetailModal>) => props.competitionId ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyCompetitionDetailModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyMatchDetailModal = lazy(() => import('./MatchDetailModal').then(module => ({ default: module.MatchDetailModal })));
export const MatchDetailModal = (props: React.ComponentProps<typeof LazyMatchDetailModal>) => props.match ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyMatchDetailModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyAdvancedStatsModal = lazy(() => import('./AdvancedStatsModal').then(module => ({ default: module.AdvancedStatsModal })));
export const AdvancedStatsModal = (props: React.ComponentProps<typeof LazyAdvancedStatsModal>) => props.isOpen ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyAdvancedStatsModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyHowToPlayModal = lazy(() => import('./HowToPlayModal').then(module => ({ default: module.HowToPlayModal })));
export const HowToPlayModal = (props: React.ComponentProps<typeof LazyHowToPlayModal>) => props.isOpen ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyHowToPlayModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyHowToUseAppModal = lazy(() => import('./HowToUseAppModal').then(module => ({ default: module.HowToUseAppModal })));
export const HowToUseAppModal = (props: React.ComponentProps<typeof LazyHowToUseAppModal>) => props.isOpen ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyHowToUseAppModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyExportPhotoPickerModal = lazy(() => import('./ExportPhotoPickerModal').then(module => ({ default: module.ExportPhotoPickerModal })));
export const ExportPhotoPickerModal = (props: React.ComponentProps<typeof LazyExportPhotoPickerModal>) => (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyExportPhotoPickerModal {...props} />
    </Suspense>
  </PanelBoundary>
);

const LazySettingsModal = lazy(() => import('./SettingsModal').then(module => ({ default: module.SettingsModal })));
export const SettingsModal = (props: React.ComponentProps<typeof LazySettingsModal>) => props.isOpen ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazySettingsModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyAddPlayerModal = lazy(() => import('./AddPlayerModal').then(module => ({ default: module.AddPlayerModal })));
export const AddPlayerModal = (props: React.ComponentProps<typeof LazyAddPlayerModal>) => props.isOpen ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyAddPlayerModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyPlayerProfileModal = lazy(() => import('./PlayerProfileModal').then(module => ({ default: module.PlayerProfileModal })));
export const PlayerProfileModal = (props: React.ComponentProps<typeof LazyPlayerProfileModal>) => props.player ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyPlayerProfileModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;

const LazyNewMatchModal = lazy(() => import('./NewMatchModal').then(module => ({ default: module.NewMatchModal })));
export const NewMatchModal = (props: React.ComponentProps<typeof LazyNewMatchModal>) => props.isOpen ? (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyNewMatchModal {...props} />
    </Suspense>
  </PanelBoundary>
) : null;


const LazyKingOfCourtModal = lazy(() => import('./KingOfCourtModal').then(module => ({ default: module.KingOfCourtModal })));
export const KingOfCourtModal = (props: React.ComponentProps<typeof LazyKingOfCourtModal>) => (
  <PanelBoundary onClose={props.onClose}>
    <Suspense fallback={<PendingPanel onClose={props.onClose} />}>
      <LazyKingOfCourtModal {...props} />
    </Suspense>
  </PanelBoundary>
);
