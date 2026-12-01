import { cn } from '@/lib/class-names'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { mascotAvatar } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup, BotGroupRoleBranchStatus } from '../../../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { worktreeWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '../native-chat/appearance/native-chat-appearance-style'
import { BotGroupMergeGateCard } from './BotGroupMergeGateCard'

const BOT_FRONTEND: Bot = {
  ...fixtureCos,
  id: 'bot-fe',
  name: 'Frontend',
  folder: 'frontend',
  folderWorkspaceId: 'fw-fe',
  agent: 'codex',
  avatar: mascotAvatar('A1')
}

const BOT_BACKEND: Bot = {
  ...fixtureCos,
  id: 'bot-be',
  name: 'Backend',
  folder: 'backend',
  folderWorkspaceId: 'fw-be',
  agent: 'claude',
  avatar: mascotAvatar('B1')
}

const BOT_QA: Bot = {
  ...fixtureCos,
  id: 'bot-qa',
  name: 'Infra',
  folder: 'infra',
  folderWorkspaceId: 'fw-infra',
  agent: 'claude',
  avatar: mascotAvatar('F1')
}

const FIXTURE_BOTS: Bot[] = [BOT_FRONTEND, BOT_BACKEND, BOT_QA]

const GROUP_REF: Pick<BotGroup, 'id' | 'hostId'> = {
  id: 'g-orca',
  hostId: LOCAL_EXECUTION_HOST_ID
}

const APPROVED_BRANCH: BotGroupRoleBranchStatus = {
  groupId: 'g-orca',
  botId: BOT_FRONTEND.id,
  botName: BOT_FRONTEND.name,
  roleBranch: 'orca/g-orca/frontend',
  roleWorktreeWorkspaceId: worktreeWorkspaceKey('orca::/orca-worktrees/g-orca-frontend'),
  worktreeId: 'orca::/orca-worktrees/g-orca-frontend',
  baseBranch: 'main',
  headSha: '8c4f1d2e9a7b6c5d',
  baseSha: 'a1b2c3d4e5f60718',
  aheadCount: 3,
  behindCount: 0,
  dirtyFileCount: 0,
  changedFilesCount: 4,
  diffStatSummary: '4 files changed, +184 -19',
  commitSummaries: [
    '8c4f1d2 feat(renderer): add role-branch status chips and merge policy menu',
    '4b19a0c fix(renderer): resolve coder relative file links against role worktree'
  ],
  state: 'approved',
  reviewerBotId: 'bot-rev',
  reviewerBotName: 'Reviewer',
  reviewSummary: 'Clean separation of header controls and zero design-system lint warnings.',
  verifyExitCode: 0,
  updatedAt: 1_700_000_000_000
}

const CONFLICT_BRANCH: BotGroupRoleBranchStatus = {
  groupId: 'g-orca',
  botId: BOT_BACKEND.id,
  botName: BOT_BACKEND.name,
  roleBranch: 'orca/g-orca/backend',
  roleWorktreeWorkspaceId: worktreeWorkspaceKey('orca::/orca-worktrees/g-orca-backend'),
  worktreeId: 'orca::/orca-worktrees/g-orca-backend',
  baseBranch: 'main',
  headSha: '2f9d7c1b3e4a5f60',
  baseSha: 'a1b2c3d4e5f60718',
  aheadCount: 2,
  behindCount: 1,
  dirtyFileCount: 0,
  changedFilesCount: 3,
  diffStatSummary: '3 files changed, +142 -28',
  commitSummaries: ['2f9d7c1 feat(main): implement atomic merge gate and conflict bounce-back'],
  state: 'conflict',
  conflictFiles: [
    'src/shared/bots/bot-group-merge-schema.ts',
    'src/main/bots/bot-group-merge-controller.ts'
  ],
  updatedAt: 1_700_000_001_000
}

const IN_REVIEW_BRANCH: BotGroupRoleBranchStatus = {
  groupId: 'g-orca',
  botId: BOT_QA.id,
  botName: BOT_QA.name,
  roleBranch: 'orca/g-orca/infra',
  roleWorktreeWorkspaceId: worktreeWorkspaceKey('orca::/orca-worktrees/g-orca-infra'),
  worktreeId: 'orca::/orca-worktrees/g-orca-infra',
  baseBranch: 'main',
  aheadCount: 1,
  behindCount: 0,
  dirtyFileCount: 1,
  diffStatSummary: '2 files changed, +46 -8',
  commitSummaries: ['9e2a11f chore(ci): wire role-worktree verify command timeout'],
  state: 'review_pending',
  reviewerBotId: 'bot-rev',
  reviewerBotName: 'Reviewer',
  updatedAt: 1_700_000_002_000
}

export const states = defineFixture({
  width: 760,
  setup: () => stubBots(FIXTURE_BOTS),
  render: () => (
    <div className="bg-background p-4">
      <div
        className={cn(
          NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
          'space-y-3 rounded-lg border border-border bg-chat-canvas p-5'
        )}
      >
        <BotGroupMergeGateCard
          group={GROUP_REF}
          branchItem={APPROVED_BRANCH}
          bot={BOT_FRONTEND}
          hasReviewer
          onRequestReview={() => {}}
          onMerge={() => {}}
        />
        <BotGroupMergeGateCard
          group={GROUP_REF}
          branchItem={CONFLICT_BRANCH}
          bot={BOT_BACKEND}
          hasReviewer
          onRequestReview={() => {}}
          onMerge={() => {}}
        />
        <BotGroupMergeGateCard
          group={GROUP_REF}
          branchItem={IN_REVIEW_BRANCH}
          bot={BOT_QA}
          hasReviewer
          onRequestReview={() => {}}
          onMerge={() => {}}
        />
      </div>
    </div>
  )
})
