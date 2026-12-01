import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { botGroupReplyDraft } from '../../../../shared/bots/bot-group-mentions'
import * as transcriptOwner from './BotGroupTranscriptOwner'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import { useBotGroupTranscript } from './use-bot-group-transcript'
import { useBotGroupRoomRead } from './use-bot-group-room-read'
import {
  botGroupRoom,
  findBotGroupRoom,
  isBotGroupMergeEventMessage,
  isBotGroupRotationMessage,
  type BotGroupMessage
} from '../../../../shared/bots/bot-group'
import { NativeChatComposer } from '../native-chat/composer/NativeChatComposer'
import { NativeChatPaneFileDropSurface } from '../native-chat/attachments/intake/NativeChatPaneFileDropSurface'
import { useBotGroupComposerRoom } from './use-bot-group-composer-room'
import { useBotGroupComposerTransport } from './use-bot-group-composer-transport'
import { useBotTranscriptFollow } from './use-bot-transcript-follow'
import { NativeChatMentionNamesContext } from '../native-chat/native-chat-markdown-mentions'
import { botGroupRoomOrder } from '../../../../shared/bots/bot-group-room-order'
import { BotGroupPeerRequestLine } from './BotGroupPeerRequestLine'
import { NativeChatTranscriptColumn } from '../native-chat/NativeChatTranscriptColumn'
import { NativeChatTranscriptViewport } from '../native-chat/NativeChatTranscriptViewport'
import { useNativeChatSurface } from '../native-chat/use-native-chat-surface'
import { NativeChatSurface, NativeChatSurfaceFindBar } from '../native-chat/NativeChatSurface'
import { useBotGroupLinkContextFor, type BotGroupRoomLinks } from './use-bot-group-room-links'
import { MessageRow } from '../native-chat/messages/rows/NativeChatMessageRow'
import { BotGroupSessionReader, type BotGroupSession } from './BotGroupSessionReader'
import { BotGroupTurn } from './BotGroupTurn'
import { BotGroupRemoteAsk } from './BotGroupRemoteAsk'
import { BotGroupTranscriptRows, useBotGroupTranscriptRows } from './bot-group-transcript-rows'
import { BotGroupApprovalDock } from './BotGroupApprovalDock'
import { BotGroupChatHeader } from './BotGroupChatHeader'
import { BotGroupMergeDivider } from './BotGroupMergeDivider'
import { BotGroupMergeGateList } from './BotGroupMergeGateCard'
import { BotGroupRotationDivider } from './BotGroupRotationDivider'
import {
  buildBotGroupOwnerRows,
  buildBotGroupRoomMemberSessions,
  buildBotGroupRoomSessionReaders
} from './bot-group-room-sessions'
import { useBotGroupRoleBranches } from './use-bot-group-role-branches'
import {
  readNativeChatDraftCache,
  writeNativeChatDraftCache
} from '../native-chat/drafts/native-chat-draft-views'
import type { NativeChatComposerHandle } from '../native-chat/composer/native-chat-composer-types'

const EMPTY_MESSAGES: BotGroupMessage[] = []

export function BotGroupChat({
  roomId,
  tabId,
  isVisible,
  isFocusedGroup
}: {
  /** The room tab's entity: the group's id, or one of its threads'. */
  roomId: string
  tabId: string
  isVisible: boolean
  isFocusedGroup: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const groups = useBotGroups()
  const place = findBotGroupRoom(groups, roomId)
  const placeGroup = place?.group
  const threadId = place?.threadId
  // Thread rooms derive a `{ ...group, members }` view; memoize so `readers` stays stable while transcript data is loading.
  const found = useMemo(
    () => (placeGroup ? botGroupRoom(placeGroup, threadId) : undefined),
    [placeGroup, threadId]
  )
  const roomName = placeGroup ? botGroupRoomLabel(placeGroup, threadId) : undefined
  useEffect(() => {
    if (roomName) {
      useAppStore.getState().setTabLabel(tabId, roomName)
    }
  }, [tabId, roomName])
  const bots = useBots()

  const [error, setError] = useState<string | null>(null)
  const [sessions, setSessions] = useState<ReadonlyMap<string, BotGroupSession>>(() => new Map())
  const report = useCallback(
    (sessionId: string, session: BotGroupSession | null) =>
      setSessions((current) => {
        if (session ? current.get(sessionId) === session : !current.has(sessionId)) {
          return current
        }
        const next = new Map(current)
        if (session) {
          next.set(sessionId, session)
        } else {
          next.delete(sessionId)
        }
        return next
      }),
    []
  )
  const { data, apply, loadEarlier, refresh } = useBotGroupTranscript(
    place?.group,
    threadId,
    isVisible,
    setError
  )
  const group = data?.group ?? found
  const loaded = data?.messages ?? EMPTY_MESSAGES
  const messages = useMemo(() => botGroupRoomOrder(loaded), [loaded])
  const sessionLocations = data?.sessionLocations
  const memberSessions = useMemo(
    () => buildBotGroupRoomMemberSessions(group, messages, sessionLocations),
    [group, messages, sessionLocations]
  )
  const fileContexts = transcriptOwner.useBotGroupFileContexts(bots, group, tabId, memberSessions)
  const roomContext = (group && fileContexts.get(group.id)) ?? null
  useBotGroupRoomRead(group?.folderWorkspaceId, isVisible)
  const readers = useMemo(
    () => buildBotGroupRoomSessionReaders(group, bots, messages),
    [group, bots, messages]
  )
  const { room, mentionNames, recipientId } = useBotGroupComposerRoom(
    `bot-group:${roomId}`,
    group,
    bots,
    (group) => apply({ kind: 'group', group: botGroupRoom(group, threadId) })
  )
  const chosenId = group?.members.find((member) => member.botId === recipientId)?.sessionId
  const chosen = chosenId ? sessions.get(chosenId) : undefined
  const composerRef = useRef<NativeChatComposerHandle>(null)
  const working =
    group?.members.some((member) => sessions.get(member.sessionId)?.isWorking) ?? false
  const [rows] = useState(() => new BotGroupTranscriptRows())
  const ownerRows = useMemo(() => buildBotGroupOwnerRows(messages), [messages])
  const ownerRowList = useMemo(() => [...ownerRows.values()], [ownerRows])
  useBotGroupTranscriptRows(rows, 'room', ownerRowList)
  const follow = useBotTranscriptFollow({
    messageCopyText: rows.messageCopyText,
    itemCount: messages.reduce(
      (count, message) =>
        count +
        1 +
        message.turns.length +
        (message.remoteAsks?.filter((ask) => ask.reply).length ?? 0),
      0
    ),
    isWorking: working,
    isVisible
  })
  const roleBranches = useBotGroupRoleBranches({
    group,
    threadId,
    onGroupUpdated: (saved) => apply({ kind: 'group', group: botGroupRoom(saved, threadId) }),
    onTimelineMessage: (message) => {
      apply({ kind: 'sent', message })
      refresh()
      follow.jumpToLatest()
    }
  })
  const roomLinkContext = roomContext?.fileLinkContext ?? null
  const linkContextFor = useBotGroupLinkContextFor(fileContexts, roomLinkContext)
  const surface = useNativeChatSurface({
    tabId,
    sessionId: `bot-group:${roomId}`,
    isVisible,
    isFocusedGroup,
    composerRef,
    transcriptRef: follow.transcriptRef,
    fileLinkContext: roomLinkContext,
    composerReady: Boolean(group),
    conversationShown: messages.length > 0,
    menu: {
      showTerminalPaneActions: false,
      fileLinkContext: linkContextFor
    },
    sessionHistory: 'workspace'
  })
  const { onLinkClick } = surface
  const roomLinks = useMemo<BotGroupRoomLinks>(
    () => ({ onLinkClick, request: surface.requestLinkActions, rootRef: surface.rootRef }),
    [onLinkClick, surface.requestLinkActions, surface.rootRef]
  )
  const stop = useCallback(
    (botId?: string) => {
      if (!group) {
        return
      }
      void callBotRpc<{ results: { ok: boolean; refusal?: { message: string } }[] }>(
        group,
        'bots.groups.stop',
        { groupId: group.id, botId, threadId }
      )
        .then(({ results }) => {
          for (const result of results) {
            if (!result.ok) {
              toast.error(
                result.refusal?.message ??
                  translate('bots.groups.stopCouldNotBeConfirmed', 'Stop could not be confirmed.')
              )
            }
          }
        })
        .catch((error: unknown) => toast.error(String(error)))
    },
    [group, threadId]
  )
  const reply = useCallback(
    (botId: string) => {
      if (!group) {
        return
      }
      const scope = `bot-group:${roomId}`
      writeNativeChatDraftCache(
        scope,
        botGroupReplyDraft(botId, readNativeChatDraftCache(scope), group, bots)
      )
      composerRef.current?.focus()
    },
    [roomId, group, bots]
  )

  const { jumpToLatest } = follow
  const onSent = useCallback(
    (message: BotGroupMessage) => {
      apply({ kind: 'sent', message })
      jumpToLatest()
    },
    [apply, jumpToLatest]
  )
  const transport = useBotGroupComposerTransport({
    roomId,
    threadId,
    group,
    chosen,
    onSent,
    onError: setError
  })
  return (
    <NativeChatPaneFileDropSurface className="relative flex h-full min-h-0 min-w-0 w-full">
      <NativeChatSurface surface={surface} working={working} data-bot-group={group?.id}>
        {group ? (
          <BotGroupChatHeader
            group={group}
            threadId={threadId}
            sessions={sessions}
            messages={messages}
            roleBranches={roleBranches}
            onGroupUpdated={(saved) =>
              apply({ kind: 'group', group: botGroupRoom(saved, threadId) })
            }
            onRotated={(result) => {
              apply({ kind: 'sent', message: result.message })
              refresh()
              roleBranches.refresh()
              jumpToLatest()
            }}
          />
        ) : null}
        {group
          ? readers.map((turn) => (
              <BotGroupSessionReader
                key={turn.sessionId}
                target={botTarget(group)}
                turn={turn}
                visible={isVisible}
                report={report}
              />
            ))
          : null}
        <NativeChatMentionNamesContext.Provider value={mentionNames}>
          <NativeChatTranscriptViewport
            scrollRef={follow.scrollRef}
            scrollerProps={follow.scrollerProps}
            toolRunScroll={follow.toolRunScroll}
            forwardedGesture={follow.forwardedGesture}
            showJump={follow.showJump}
            onJump={follow.jumpToLatest}
            overlays={<NativeChatSurfaceFindBar surface={surface} isVisible={isVisible} />}
          >
            <transcriptOwner.BotGroupTranscriptOwner
              context={roomContext}
              sessionId={null}
              tabId={tabId}
              isVisible={isVisible}
            >
              <NativeChatTranscriptColumn
                ref={follow.contentRef}
                className="space-y-6 overflow-x-clip py-6"
              >
                {data?.hasEarlier ? (
                  <Button variant="ghost" size="sm" onClick={loadEarlier}>
                    {t('bots.groups.loadEarlierMessages', 'Load earlier messages')}
                  </Button>
                ) : null}
                {!data ? (
                  <p className="text-sm text-chat-foreground-faint">
                    {t('bots.groups.loadingGroup', 'Loading group…')}
                  </p>
                ) : messages.length === 0 ? (
                  <div className="py-12 text-center">
                    <h2 className="text-sm font-medium text-chat-foreground">{group?.name}</h2>
                    <p className="mt-2 text-sm text-chat-foreground-faint">
                      {t(
                        'bots.groups.startAConversationWithThisGroupMentionBots',
                        'Start a conversation with this group. Mention bots with @Name or @everyone.'
                      )}
                    </p>
                  </div>
                ) : (
                  messages.map((message) => (
                    <div key={message.id} className="space-y-5">
                      {isBotGroupMergeEventMessage(message) && message.mergeEvent ? (
                        <BotGroupMergeDivider group={data.group} event={message.mergeEvent} />
                      ) : isBotGroupRotationMessage(message) && message.rotation ? (
                        <BotGroupRotationDivider
                          group={data.group}
                          event={message.rotation}
                          bots={bots}
                        />
                      ) : ownerRows.has(message.id) ? (
                        <MessageRow
                          message={ownerRows.get(message.id)!}
                          expandSignal={false}
                          structuredAttachments
                          runtimeContext={roomContext?.runtimeContext ?? null}
                          onScrollMessageToTop={follow.scrollMessageToTop}
                        />
                      ) : (
                        <BotGroupPeerRequestLine message={message} />
                      )}
                      {message.turns.map((turn) => (
                        <BotGroupTurn
                          key={turn.operationId}
                          hostId={data.group.hostId}
                          turn={turn}
                          tabId={tabId}
                          isVisible={isVisible}
                          files={transcriptOwner.selectBotGroupTurnFileContext(
                            fileContexts,
                            turn.sessionId,
                            turn.botId
                          )}
                          roomLinks={roomLinks}
                          roomRows={rows}
                          session={sessions.get(turn.sessionId)}
                          onStop={stop}
                          onReply={reply}
                          scrollMessageToTop={follow.scrollMessageToTop}
                        />
                      ))}
                      {message.remoteAsks?.map((ask) => (
                        <BotGroupRemoteAsk key={ask.requestId} ask={ask} />
                      ))}
                    </div>
                  ))
                )}
                {group ? (
                  <BotGroupMergeGateList group={group} bots={bots} controller={roleBranches} />
                ) : null}
              </NativeChatTranscriptColumn>
            </transcriptOwner.BotGroupTranscriptOwner>
          </NativeChatTranscriptViewport>
        </NativeChatMentionNamesContext.Provider>
        {group ? <BotGroupApprovalDock group={group} sessions={sessions} /> : null}
        <NativeChatComposer
          ref={composerRef}
          terminalTabId={tabId}
          paneKey={`bot-group:${roomId}`}
          draftScopeKey={`bot-group:${roomId}`}
          targetPtyId={null}
          agent={readers.find((reader) => reader.sessionId === chosenId)?.agent ?? 'claude'}
          structuredTransport={transport}
          room={room}
          isWorking={working}
          canSend={Boolean(group)}
          onStop={() => stop()}
          notices={error ? [{ key: 'bot-group-error', kind: 'error', text: error }] : []}
        />
      </NativeChatSurface>
    </NativeChatPaneFileDropSurface>
  )
}
