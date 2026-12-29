import type { UserProfile } from "@bbl/contracts";
import { proposeLinks, refuseLink, setLink, type LinkProposals, type LinkRelation } from "@bbl/import";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { Capture, CaptureBookmark } from "./capture/Capture";
import { tauriLinks } from "./capture/link";
import { InboxView } from "./classer/InboxView";
import { syncProfile } from "./classer/classer";
import { startClasser, type Classer } from "./classer/runtime";
import { HomeView, loadHome } from "./home/HomeView";
import { LessonView } from "./lesson/LessonView";
import { ClaudeCodeProvider, sqlTraceSink } from "./llm/claude-code-provider";
import { Onboarding, type ClaudeCheck } from "./onboarding/Onboarding";
import { loadOnboarding, saveOnboarding } from "./onboarding/onboarding-state";
import { PracticeView } from "./practice/PracticeView";
import { DiagnosticPanel } from "./quiz/DiagnosticPanel";
import { QuizPanel } from "./quiz/QuizPanel";
import { createReviews } from "./review/review";
import { Search } from "./search/Search";
import { loadIndex } from "./search/engine";
import { AgentSettingsView } from "./settings/AgentSettingsView";
import { BackupNotice, BackupSettings } from "./settings/BackupSettings";
import { ProfileSettings } from "./settings/ProfileSettings";
import { AppShell } from "./shell/AppShell";
import { SourcesView } from "./sources/SourcesView";
import { openAppDb } from "./db/app-db";
import { DatabaseNotice } from "./db/DatabaseNotice";
import { createKeep, type Keep } from "./db/keep";
import { loadSettings, resolveRoute } from "./settings/agent-settings";
import { createLinkFinder } from "./tree/link-finder";
import { mergeSkill, retireSkill } from "./tree/skill-edit";
import { loadTree } from "./tree/tree-data";
import { TreeView } from "./tree/TreeView";
import { VideoPanel } from "./video/VideoPanel";
import { tauriUpdates, useUpdates, type UpdateBackend } from "./updates/updates";
import { UpdateNotice, UpdateSettings } from "./updates/UpdateViews";

// La vérification de connexion n'écrit pas de trace.
const defaultCheck: ClaudeCheck = () => new ClaudeCodeProvider(invoke as never, { record: () => {} }).status();

const defaultTree = async () => loadTree(await openAppDb());
const treeEdit = {
  retire: async (id: string) => retireSkill(await openAppDb(), id),
  merge: async (from: string, into: string) => mergeSkill(await openAppDb(), from, into),
  link: async (self: string, other: string, relation: LinkRelation | null, replace?: boolean) =>
    setLink(await openAppDb(), self, other, relation, replace),
};
// Un seul : ses écritures restent dans l'ordre.
let keeping: Promise<Keep> | null = null;
const linkKeep = () => (keeping ??= openAppDb().then(createKeep));
const linkFinder = createLinkFinder(async () => {
  const db = await openAppDb();
  const provider = new ClaudeCodeProvider(invoke as never, sqlTraceSink(db.run));
  return proposeLinks(db, { provider, route: resolveRoute(loadSettings(), "extractor") });
}, async (one, other) => refuseLink(await openAppDb(), one, other), {
  read: async () => (await linkKeep()).read<LinkProposals>("liens"),
  write: (result) => void linkKeep().then((keep) => keep.write("liens", result)),
});
const defaultHome = async () => loadHome(await openAppDb());
const reviews = createReviews(openAppDb);
const defaultSearch = async () => loadIndex(await openAppDb());
const defaultSaveProfile = async (profile: UserProfile) => syncProfile(await openAppDb(), profile);

interface AppProps {
  tree?: typeof defaultTree;
  home?: typeof defaultHome;
  updates?: UpdateBackend;
  checkClaude?: ClaudeCheck;
  classer?: typeof startClasser;
  saveProfile?: typeof defaultSaveProfile;
  search?: typeof defaultSearch;
}

export function App({ checkClaude = defaultCheck, classer: start = startClasser, tree = defaultTree, home = defaultHome, updates: updateBackend = tauriUpdates, saveProfile = defaultSaveProfile, search = defaultSearch }: AppProps) {
  const updates = useUpdates(updateBackend);
  const [onboarding, setOnboarding] = useState(loadOnboarding);
  const [classer, setClasser] = useState<Classer | null>(null);
  const [lessonSkill, setLessonSkill] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Destination choisie dans la recherche : un nouvel objet à chaque fois, pour y retourner aussi.
  const [treeFocus, setTreeFocus] = useState<{ id: string } | null>(null);
  const [passage, setPassage] = useState<{ anchor: string } | null>(null);
  // La file reprend dès l'ouverture de l'app, même sans passer par la boîte de réception.
  useEffect(() => {
    if (onboarding.done) start(onboarding.profile).then(setClasser, (e: unknown) => setError(String(e)));
  }, [onboarding.done]);
  if (!onboarding.done) {
    return (
      <Onboarding
        checkClaude={checkClaude}
        onDone={(s) => {
          saveOnboarding(s);
          setOnboarding(s);
        }}
      />
    );
  }
  return (
    <>
    <AppShell
      banner={<><DatabaseNotice /><BackupNotice /><UpdateNotice updates={updates} /></>}
      tools={(go) => (
        <Search load={search}
          openSkill={(skillId) => {
            setTreeFocus({ id: skillId });
            go("tree");
          }}
          openPassage={(skillId, anchor) => {
            setLessonSkill(skillId);
            setPassage({ anchor });
            go("lesson");
          }} />
      )}
      render={(id, go) => {
        if (id === "settings") {
          return (
            <>
              <UpdateSettings updates={updates} />
              <ProfileSettings profile={onboarding.profile} save={async (profile) => {
                await saveProfile(profile);
                const next = { ...onboarding, profile };
                saveOnboarding(next);
                setOnboarding(next);
              }} />
              <AgentSettingsView />
              <BackupSettings />
              <CaptureBookmark />
            </>
          );
        }
        if (id === "home") {
          return <HomeView load={home} reviews={reviews} onOpenCourse={(skillId) => {
            setLessonSkill(skillId);
            go("lesson");
          }} onOpenProject={(skillId) => {
            setLessonSkill(skillId);
            go("workshop");
          }} />;
        }
        if (id === "tree") {
          return <TreeView load={tree} focus={treeFocus} onFocused={() => setTreeFocus(null)} edit={treeEdit} finder={linkFinder} onOpenCourse={(skillId) => {
            setLessonSkill(skillId);
            go("lesson");
          }} onOpenProject={(skillId) => {
            setLessonSkill(skillId);
            go("workshop");
          }} />;
        }
        if (id === "sources") return <SourcesView trust={classer?.trust} submit={classer?.submit} refresh={classer?.refresh} watch={classer?.watch} />;
        if (classer && id === "lesson") {
          return (
            <div className="flex flex-col gap-4">
              <LessonView lessons={classer.lessons} skillId={lessonSkill} focus={passage} onFocused={() => setPassage(null)} onSelect={setLessonSkill}
                diagnostic={lessonSkill && <DiagnosticPanel key={`DiagnosticPanel-${lessonSkill}`} quizzes={classer.quizzes} skillId={lessonSkill} />}
                video={lessonSkill && <VideoPanel key={`VideoPanel-${lessonSkill}`} videos={classer.videos} skillId={lessonSkill} />} />
              {lessonSkill && <QuizPanel key={`QuizPanel-${lessonSkill}`} quizzes={classer.quizzes} skillId={lessonSkill} />}
            </div>
          );
        }
        if (classer && id === "workshop") return <PracticeView practices={classer.practices} skillId={lessonSkill} onSelect={setLessonSkill} />;
        if (classer) return <InboxView load={classer.list} submit={classer.submit} submitPdf={classer.submitPdf} submitImage={classer.submitImage} retry={classer.retry} refreshPage={classer.refresh} readMore={classer.readMore} remove={classer.remove} trust={classer.trust} unattached={classer.unattached} attach={classer.attach} notice={classer.notice} conflicts={classer.conflicts} arbitrate={classer.arbitrate} web={classer} subscribe={classer.subscribe} />;
        return <p className="px-2 text-sm">{error ? `Base locale indisponible : ${error}` : "Ouverture de la base locale…"}</p>;
      }}
    />
    <Capture submit={classer?.submit} submitImage={classer?.submitImage} submitPdf={classer?.submitPdf} links={tauriLinks} />
    </>
  );
}
