'use client';

/**
 * Painel do assistente da Cosmos AI (#1003), aberto pelo ícone da Cosmos no cabeçalho em qualquer tela: lateral
 * no desktop, tela cheia no celular (sheet). Composição dos exemplos aprovados: conversa com rolagem ancorada
 * (c-message-scroller-3), resposta em fluxo com marcador de espera (c-message-7), ações de copiar e perguntar de
 * novo (c-message-4, sem avaliação), sugestões em bolhas (c-bubble-6), vazio com pilha de ícone (c-icon-stack-5),
 * campo com botão de enviar (c-input-group-18, sem microfone, busca nem seletor de modelo) e blocos de código
 * (c-code-block-18). Anexos na pergunta (#1065) pelo exemplo c-attachment-2: imagem, PDF ou texto, lidos e
 * conferidos aqui antes de mandar, com a estimativa já contando o anexo. O arquivo fica só na memória da tela e da
 * pergunta. O cliente vê só créditos: a estimativa antes e o gasto real depois.
 * O modo "Dados da API" (#1006) responde consultando a API e mostra de onde veio cada número, com "Ver código" e
 * "Transformar em widget". Ele não leva anexo.
 */
import {
  ASSISTANT_ATTACHMENT_LIMITS,
  ATTACHMENT_ACCEPT,
  type AttachmentError,
  type AttachmentKind,
  checkAttachments,
  readAttachment,
} from '@galaxie/cosmos/assistant-attachments';
import {
  ArrowUpIcon,
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  ImageIcon,
  PaperclipIcon,
  RefreshCwIcon,
  SquareIcon,
  XIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';

import { ApiCodeButton } from '@/components/docs/api-code-button';
import { IconStack } from '@/components/reui/icon-stack';
import {
  CodeBlock,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
  markdownFences,
} from '@/components/reui/code-block/code-block';
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
} from '@/components/ui/attachment';
import { Bubble, BubbleContent, BubbleGroup } from '@/components/ui/bubble';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Field, FieldError } from '@/components/ui/field';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from '@/components/ui/input-group';
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker';
import { Message, MessageAvatar, MessageContent, MessageFooter } from '@/components/ui/message';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from '@/components/ui/message-scroller';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { estimateAssistantQuestion } from '@/lib/cosmos/assistant-actions';
import { askDataWithCosmos, dataQuestionMode } from '@/lib/cosmos/data-question-actions';
import type { DataSource } from '@/lib/cosmos/data-question-server';
import { requestPath, requestSearch } from '@/lib/galaxie/request';
import { readAssistantStream, type AssistantErrorCode } from '@/lib/cosmos/assistant-stream';
import { readScreenContext, routeOf, suggestionGroup } from '@/lib/cosmos/screen-context';
import { useI18n } from '@/lib/i18n/client';
import { fill } from '@/lib/i18n/text';

import { CosmosIcon } from './cosmos-icon';
import { CosmosMarkdown } from './cosmos-markdown';
import { numberFormat } from '@/lib/i18n/format';

/** Mesmo limite do servidor (`QUESTION_MAX`). */
const QUESTION_MAX = 2000;
const ESTIMATE_DELAY_MS = 600;
/** Mesmo limite do servidor (`DATA_QUESTION_MAX`). */
const DATA_QUESTION_MAX = 600;

type Mode = 'docs' | 'data';

/** Anexo lido no navegador: o que a estimativa precisa e o conteúdo em base64 para a pergunta. */
interface PendingFile {
  id: string;
  name: string;
  kind: AttachmentKind;
  bytes: number;
  pages?: number;
  data: string;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Anexo na conversa: o nome e o tipo; o conteúdo só fica enquanto a resposta pode ser pedida de novo. */
type TurnFile = Omit<PendingFile, 'data'> & { data?: string };

const metaOf = (f: PendingFile) => ({ kind: f.kind, bytes: f.bytes, ...(f.pages ? { pages: f.pages } : {}) });

interface Turn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Só da resposta. */
  status?: 'waiting' | 'streaming' | 'done' | 'error';
  error?: AssistantErrorCode;
  charged?: number;
  available?: number;
  /** Assinatura do servidor: só resposta assinada volta para o histórico do prompt. */
  sig?: string;
  /** Pergunta que gerou a resposta (para "perguntar de novo"). */
  question?: string;
  /**
   * Anexos da pergunta: os nomes na conversa e, na resposta que falhou, os arquivos para "perguntar de novo". Numa
   * resposta pronta o conteúdo sai da memória.
   */
  files?: TurnFile[];
  /** Modo da pergunta: "dados" responde pela API, com as fontes. */
  mode?: Mode;
  /** Fontes da resposta do modo "dados". */
  sources?: DataSource[];
  /** Aviso no lugar do texto do erro (o modo "dados" tem casos próprios). */
  errorMessage?: string;
  /** Nota abaixo da resposta (sem dado: nada foi cobrado). */
  note?: string;
}

const history = (turns: Turn[]) =>
  turns
    .filter((t) => t.role === 'user' || (t.status === 'done' && t.sig))
    .map((t) => ({ role: t.role, text: t.text, ...(t.sig ? { sig: t.sig } : {}) }));

export function CosmosAssistant({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, locale, region } = useI18n();
  const T = t.cosmos.assistant;
  const n = numberFormat({ locale, region }, { maximumFractionDigits: 2 });
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [estimate, setEstimate] = useState<number | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [route, setRoute] = useState('/');
  const [mode, setMode] = useState<Mode>('docs');
  const [dataMode, setDataMode] = useState<{
    available: boolean;
    minCredits: number;
    retry?: boolean;
  } | null>(null);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const attachButton = useRef<HTMLButtonElement>(null);
  const hintId = useId();
  // sobe a cada pergunta: leitura que termina depois do envio não devolve os anexos já mandados
  const generation = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const counter = useRef(0);
  const busy = turns.some((x) => x.status === 'waiting' || x.status === 'streaming');
  const dataBusy = turns.some((x) => x.mode === 'data' && x.status === 'waiting');
  // a estimativa só muda com a conversa já fechada, não a cada pedaço da resposta
  const turnsRef = useRef(turns);
  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);
  const settled = history(turns).length;

  // a rota é lida ao abrir e a cada troca de tela (o painel mora no layout): sugestões e contexto são da tela de trás
  const pathname = usePathname();
  useEffect(() => {
    if (open) setRoute(routeOf(window.location.pathname));
  }, [open, pathname]);

  // o modo "Dados da API" aparece se a função estiver no catálogo e o cargo puder perguntar (lido uma vez; recusa
  // passageira, pelo limite ou pela rede, é lida de novo na próxima abertura do painel)
  const modeKnown = dataMode !== null && !dataMode.retry;
  useEffect(() => {
    if (!open || modeKnown) return;
    let live = true;
    dataQuestionMode()
      .then((r) => live && setDataMode(r))
      .catch(() => live && setDataMode({ available: false, minCredits: 0, retry: true }));
    return () => {
      live = false;
    };
  }, [open, modeKnown]);
  const dataOn = mode === 'data' && !!dataMode?.available;
  const maxLength = dataOn ? DATA_QUESTION_MAX : QUESTION_MAX;

  // para a resposta em andamento se o painel for desmontado
  useEffect(() => () => abortRef.current?.abort(), []);

  // estimativa antes de perguntar, com uma pausa para não chamar a cada tecla
  useEffect(() => {
    const question = draft.trim();
    if (!open || dataOn || !question || question.length > QUESTION_MAX) {
      setEstimate(null);
      setEstimating(false);
      return;
    }
    setEstimating(true);
    let live = true;
    const id = window.setTimeout(async () => {
      try {
        const r = await estimateAssistantQuestion({
          question,
          context: readScreenContext(),
          history: history(turnsRef.current),
          // só o tipo e o tamanho: o conteúdo vai na pergunta de verdade
          attachments: files.map(metaOf),
        });
        // 0 = equipe Galaxie (não gasta créditos do cliente): sem o "cerca de N créditos"
        if (live) setEstimate(r.ok && r.credits > 0 ? r.credits : null);
      } catch {
        if (live) setEstimate(null);
      } finally {
        if (live) setEstimating(false);
      }
    }, ESTIMATE_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [draft, open, settled, files, dataOn]);

  const L = ASSISTANT_ATTACHMENT_LIMITS;
  const attachmentText = (error: AttachmentError, name = '') =>
    fill(T.attachmentErrors[error], {
      name,
      max: L.maxFiles,
      pages: L.maxPdfPages,
      mb: n.format(
        (error === 'total'
          ? L.maxTotalBytes
          : name && /\.(txt|md|csv|json|log|xml|ya?ml)$/i.test(name)
            ? L.maxTextBytes
            : L.maxImageBytes) / 1_000_000,
      ),
    });

  /**
   * Lê os arquivos escolhidos com a mesma regra do servidor; o que não cabe nem entra na lista. Enquanto lê, enviar
   * e anexar ficam travados; as contas de quantidade e soma são feitas contra a lista do momento.
   */
  async function addFiles(list: FileList | null) {
    if (!list?.length) return;
    const round = generation.current;
    setFileError(null);
    setReading(true);
    const read: PendingFile[] = [];
    let error: string | null = null;
    // quantidade e soma conferidas antes de ler: escolher 50 fotos de uma vez não enche a memória
    let slots = L.maxFiles - files.length;
    let total = files.reduce((sum, f) => sum + f.bytes, 0);
    try {
      for (const file of Array.from(list)) {
        if (slots <= 0) {
          error = attachmentText('count');
          break;
        }
        // tamanho antes de ler: um arquivo enorme nem chega à memória
        if (file.size > Math.max(L.maxImageBytes, L.maxPdfBytes)) {
          error = attachmentText('size', file.name);
          continue;
        }
        if (total + file.size > L.maxTotalBytes) {
          error = attachmentText('total');
          continue;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const r = readAttachment(file.name, bytes);
        if (!r.ok) {
          error = attachmentText(r.error, file.name);
          continue;
        }
        read.push({
          id: `f${counter.current++}`,
          name: r.file.name,
          kind: r.file.kind,
          bytes: r.file.bytes,
          ...(r.file.pages ? { pages: r.file.pages } : {}),
          data: toBase64(bytes),
        });
        slots -= 1;
        total += r.file.bytes;
      }
    } catch {
      error = attachmentText('type');
    } finally {
      setReading(false);
    }
    // uma pergunta saiu enquanto lia: estes arquivos não entram na próxima sem a pessoa escolher de novo
    if (round !== generation.current) return;
    setFiles((current) => {
      const next = [...current];
      for (const f of read) {
        const over = checkAttachments([...next, f]);
        if (over) {
          error = attachmentText(over);
          continue;
        }
        next.push(f);
      }
      return next;
    });
    if (error) setFileError(error);
  }

  const patch = (id: string, change: Partial<Turn>) =>
    setTurns((all) => all.map((x) => (x.id === id ? { ...x, ...change } : x)));

  async function askData(q: string) {
    if (busy) return;
    const round = counter.current++;
    const answerId = `a${round}`;
    setDraft('');
    setTurns((all) => [
      ...all,
      { id: `q${round}`, role: 'user', text: q },
      { id: answerId, role: 'assistant', text: '', status: 'waiting', question: q, mode: 'data' },
    ]);
    const D = T.data;
    try {
      const r = await askDataWithCosmos({ question: q, context: readScreenContext() });
      if (!r.ok) {
        // a trava do estado da conta e o motivo da equipe (#1835) voltam já como frase traduzida, não como código
        if (
          !(r.error in T.errors) &&
          r.error !== 'empty' &&
          r.error !== 'tooLong' &&
          r.error !== 'unreadable'
        ) {
          patch(answerId, { status: 'error', error: 'failed', errorMessage: r.error });
          return;
        }
        const code: AssistantErrorCode =
          r.error === 'empty' || r.error === 'tooLong'
            ? 'bad_request'
            : r.error === 'unreadable'
              ? 'failed'
              : r.error;
        patch(answerId, {
          status: 'error',
          error: code,
          ...(r.error === 'unreadable' ? { errorMessage: D.unreadable } : {}),
        });
        return;
      }
      const v = r.result;
      if (v.status === 'unverified')
        patch(answerId, { status: 'error', error: 'failed', errorMessage: D.unverified });
      else
        patch(answerId, {
          status: 'done',
          // "sem dado": a frase fixa, nunca o texto do modelo
          text: v.status === 'answered' ? v.answer : D.noDataAnswer,
          sources: v.sources,
          ...(v.status === 'answered' && dataMode?.minCredits ? { charged: v.charged } : {}),
          ...(v.status === 'no_data' ? { note: D.noData } : {}),
        });
    } catch {
      patch(answerId, { status: 'error', error: 'failed' });
    }
  }

  async function ask(question: string, attached: readonly TurnFile[] = files) {
    const q = question.trim();
    if (!q || busy || reading) return;
    if (dataOn) {
      if (q.length <= DATA_QUESTION_MAX) await askData(q);
      return;
    }
    if (q.length > QUESTION_MAX) return;
    const round = counter.current++;
    const userId = `q${round}`;
    const answerId = `a${round}`;
    const before = history(turns);
    setDraft('');
    setEstimate(null);
    setFiles([]);
    setFileError(null);
    generation.current += 1;
    const names = attached.map(({ data: _data, ...f }) => f);
    setTurns((all) => [
      ...all,
      { id: userId, role: 'user', text: q, ...(attached.length ? { files: names } : {}) },
      {
        id: answerId,
        role: 'assistant',
        text: '',
        status: 'waiting',
        question: q,
        ...(attached.length ? { files: [...attached] } : {}),
      },
    ]);
    const controller = new AbortController();
    abortRef.current = controller;
    let text = '';
    try {
      const res = await fetch('/api/client/cosmos/assistant', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          question: q,
          context: readScreenContext(),
          history: before,
          ...(attached.length
            ? { attachments: attached.map((f) => ({ name: f.name, data: f.data ?? '' })) }
            : {}),
        }),
        signal: controller.signal,
      });
      for await (const event of readAssistantStream(res)) {
        if (event.type === 'start') patch(answerId, { status: 'streaming' });
        else if (event.type === 'delta') {
          text += event.text;
          patch(answerId, { text, status: 'streaming' });
        } else if (event.type === 'done')
          patch(answerId, {
            status: 'done',
            // resposta pronta: o conteúdo dos anexos sai da memória
            ...(attached.length ? { files: names } : {}),
            // a equipe Galaxie não gasta créditos do cliente: sem a linha de cobrança
            ...(event.staff ? {} : { charged: event.charged, available: event.available }),
            ...(event.sig ? { sig: event.sig } : {}),
          });
        else patch(answerId, { status: 'error', error: event.code, text: '' });
      }
    } catch {
      // "Parar" depois de chegar texto: fica o que veio (o servidor cobra só o que entregou); antes, nada foi gasto
      if (text) patch(answerId, { status: 'done', text, ...(attached.length ? { files: names } : {}) });
      else patch(answerId, { status: 'error', error: 'failed', text: '' });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }

  const group = suggestionGroup(route);
  const suggestions = Object.values(T.suggestions[group]);
  const errorText = (code: AssistantErrorCode) => fill(T.errors[code], { max: maxLength });
  const costLine = dataOn
    ? dataMode!.minCredits > 0
      ? fill(T.data.from, { credits: n.format(dataMode!.minCredits) })
      : T.data.free
    : estimating
      ? T.estimating
      : estimate !== null
        ? fill(T.estimate, { credits: n.format(estimate) })
        : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        data-cosmos-assistant
        className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <SheetHeader className="border-b">
          <SheetTitle className="flex items-center gap-2">
            <CosmosIcon aria-hidden className="size-5" />
            {T.title}
          </SheetTitle>
          <SheetDescription>{T.description}</SheetDescription>
          <Link
            href="/client/cosmos"
            onClick={() => onOpenChange(false)}
            className={buttonVariants({ variant: 'outline', size: 'xs', className: 'self-start' })}
          >
            {T.wallet}
          </Link>
        </SheetHeader>

        <div className="min-h-0 flex-1">
          {turns.length === 0 ? (
            <div className="flex h-full flex-col overflow-y-auto">
              <Empty className="py-8">
                <EmptyHeader>
                  <EmptyMedia>
                    <IconStack aria-hidden="true" className="text-primary h-24 w-22">
                      <CosmosIcon className="text-primary size-5" />
                    </IconStack>
                  </EmptyMedia>
                  <EmptyTitle>{T.emptyTitle}</EmptyTitle>
                  <EmptyDescription>{T.emptyDescription}</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <BubbleGroup aria-label={T.suggestionsLabel} className="w-full">
                    {suggestions.map((s) => (
                      <Bubble key={s} variant="tinted" align="end">
                        <BubbleContent render={<button type="button" onClick={() => void ask(s)} />}>
                          {s}
                        </BubbleContent>
                      </Bubble>
                    ))}
                  </BubbleGroup>
                </EmptyContent>
              </Empty>
            </div>
          ) : (
            <MessageScrollerProvider scrollPreviousItemPeek={64} scrollMargin={16}>
              <MessageScroller className="h-full">
                <MessageScrollerViewport aria-label={T.title}>
                  <MessageScrollerContent className="gap-5 p-4">
                    {turns.map((turn) => (
                      <MessageScrollerItem
                        key={turn.id}
                        messageId={turn.id}
                        scrollAnchor={turn.role === 'user'}
                      >
                        {turn.role === 'user' ? (
                          <Message align="end">
                            <MessageContent>
                              <Bubble variant="muted" align="end">
                                <BubbleContent className="space-y-2">
                                  <span className="sr-only">{T.you}: </span>
                                  {turn.files?.length ? (
                                    <FileChips files={turn.files} label={T.attachments} />
                                  ) : null}
                                  <p className="whitespace-pre-wrap">{turn.text}</p>
                                </BubbleContent>
                              </Bubble>
                            </MessageContent>
                          </Message>
                        ) : (
                          <AnswerMessage
                            turn={turn}
                            busy={busy}
                            labels={T}
                            errorText={errorText}
                            format={(v) => n.format(v)}
                            onRetry={() =>
                              turn.question &&
                              void (turn.mode === 'data'
                                ? askData(turn.question)
                                : ask(turn.question, turn.files ?? []))
                            }
                            onNavigate={() => onOpenChange(false)}
                          />
                        )}
                      </MessageScrollerItem>
                    ))}
                  </MessageScrollerContent>
                </MessageScrollerViewport>
                <MessageScrollerButton variant="outline" className="rounded-full shadow-sm" />
              </MessageScroller>
            </MessageScrollerProvider>
          )}
        </div>

        <form
          className="shrink-0 border-t p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(draft);
          }}
        >
          <Field>
            <input
              ref={fileInput}
              type="file"
              accept={ATTACHMENT_ACCEPT}
              multiple
              hidden
              tabIndex={-1}
              onChange={(e) => {
                void addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            {dataMode?.available ? (
              <ToggleGroup
                variant="outline"
                size="sm"
                value={[mode]}
                onValueChange={(next) => {
                  if (!next[0]) return;
                  setMode(next[0] as Mode);
                  if (next[0] === 'data') {
                    // o modo dados aceita menos texto e nenhum anexo: o que não cabe seria recusado sem aviso
                    setDraft((d) => d.slice(0, DATA_QUESTION_MAX));
                    setFiles([]);
                    setFileError(null);
                  }
                }}
                aria-label={T.data.modeLabel}
              >
                <ToggleGroupItem value="docs">{T.data.modeDocs}</ToggleGroupItem>
                <ToggleGroupItem value="data">{T.data.modeData}</ToggleGroupItem>
              </ToggleGroup>
            ) : null}
            <InputGroup>
              {files.length ? (
                <InputGroupAddon align="block-start">
                  <FileChips
                    files={files}
                    label={T.attachments}
                    removeLabel={(name) => fill(T.removeAttachment, { name })}
                    onRemove={(id) => {
                      setFiles((all) => all.filter((f) => f.id !== id));
                      setFileError(null);
                      // o chip some: o foco vai para o clipe, em vez de cair no começo da página
                      attachButton.current?.focus();
                    }}
                  />
                </InputGroupAddon>
              ) : null}
              <InputGroupTextarea
                aria-label={T.inputLabel}
                placeholder={dataOn ? T.data.placeholder : T.placeholder}
                className="max-h-48 min-h-24 pb-12"
                value={draft}
                maxLength={maxLength}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void ask(draft);
                  }
                }}
              />
              <InputGroupAddon align="block-end">
                {dataOn ? null : (
                  <InputGroupButton
                    ref={attachButton}
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={T.attach}
                    aria-describedby={hintId}
                    title={fill(T.attachHint, { max: L.maxFiles })}
                    disabled={busy || reading || files.length >= L.maxFiles}
                    onClick={() => fileInput.current?.click()}
                  >
                    {reading ? <Spinner /> : <PaperclipIcon aria-hidden />}
                  </InputGroupButton>
                )}
                <span className="text-muted-foreground text-xs" aria-live="polite">
                  {costLine}
                </span>
                {busy ? (
                  <InputGroupButton
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    className="ml-auto"
                    // a consulta à API não tem como parar no meio (roda no servidor): o botão fica, desligado
                    aria-label={dataBusy ? T.data.notStoppable : T.stop}
                    title={dataBusy ? T.data.notStoppable : T.stop}
                    disabled={dataBusy}
                    onClick={() => abortRef.current?.abort()}
                  >
                    <SquareIcon className="size-3.5" aria-hidden />
                  </InputGroupButton>
                ) : (
                  <InputGroupButton
                    type="submit"
                    variant="default"
                    size="icon-xs"
                    className="ml-auto"
                    aria-label={T.send}
                    title={T.send}
                    disabled={!draft.trim() || reading}
                  >
                    <ArrowUpIcon className="size-4" aria-hidden />
                  </InputGroupButton>
                )}
              </InputGroupAddon>
            </InputGroup>
            {fileError ? <FieldError>{fileError}</FieldError> : null}
            <span id={hintId} className="sr-only">
              {fill(T.attachHint, { max: L.maxFiles })}
            </span>
            {/* o resumo dos anexos é anunciado a cada arquivo que entra ou sai (c-attachment-2) */}
            <span className="sr-only" aria-live="polite">
              {files.length ? fill(T.attachedCount, { count: files.length, max: L.maxFiles }) : ''}
            </span>
          </Field>
        </form>
      </SheetContent>
    </Sheet>
  );
}

type Labels = ReturnType<typeof useI18n>['t']['cosmos']['assistant'];

/** Anexos em fila (c-attachment-2): rolam de lado em vez de empurrar a conversa. */
function FileChips({
  files,
  label,
  removeLabel,
  onRemove,
}: {
  files: readonly TurnFile[];
  label: string;
  removeLabel?: (name: string) => string;
  onRemove?: (id: string) => void;
}) {
  return (
    <AttachmentGroup role="group" aria-label={label}>
      {files.map((file) => (
        <Attachment key={file.id} size="xs" className="max-w-52">
          <AttachmentMedia>
            {file.kind === 'image' ? <ImageIcon aria-hidden="true" /> : <FileTextIcon aria-hidden="true" />}
          </AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle>{file.name}</AttachmentTitle>
          </AttachmentContent>
          {onRemove ? (
            <AttachmentActions>
              <AttachmentAction
                type="button"
                aria-label={removeLabel?.(file.name) ?? file.name}
                onClick={() => onRemove(file.id)}
              >
                <XIcon aria-hidden="true" />
              </AttachmentAction>
            </AttachmentActions>
          ) : null}
        </Attachment>
      ))}
    </AttachmentGroup>
  );
}

function AnswerMessage({
  turn,
  busy,
  labels: T,
  errorText,
  format,
  onRetry,
  onNavigate,
}: {
  turn: Turn;
  busy: boolean;
  labels: Labels;
  errorText: (code: AssistantErrorCode) => string;
  format: (v: number) => string;
  onRetry: () => void;
  onNavigate: () => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(id);
  }, [copied]);

  const done = turn.status === 'done';
  const waiting = turn.status === 'waiting' || (turn.status === 'streaming' && !turn.text);

  if (turn.status === 'error') {
    const action =
      turn.error === 'insufficient'
        ? T.recharge
        : turn.error === 'disabled' || turn.error === 'no_wallet'
          ? T.enable
          : null;
    return (
      <Message>
        <MessageAvatar className="size-8">
          <CosmosIcon aria-hidden className="text-muted-foreground size-4" />
        </MessageAvatar>
        <MessageContent>
          <Bubble variant="outline" className="max-w-full">
            <BubbleContent>
              <p role="alert">{turn.errorMessage ?? errorText(turn.error ?? 'failed')}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {action ? (
                  <Link href="/client/cosmos" onClick={onNavigate} className={buttonVariants({ size: 'sm' })}>
                    {action}
                  </Link>
                ) : null}
                {turn.error === 'failed' ||
                turn.error === 'unavailable' ||
                turn.error === 'busy' ||
                turn.error === 'rate_limited' ? (
                  <Button variant="outline" size="sm" disabled={busy} onClick={onRetry}>
                    <RefreshCwIcon data-icon="inline-start" aria-hidden />
                    {T.retry}
                  </Button>
                ) : null}
              </div>
            </BubbleContent>
          </Bubble>
        </MessageContent>
      </Message>
    );
  }

  return (
    <Message>
      <MessageAvatar className="size-8">
        <CosmosIcon aria-hidden className="text-muted-foreground size-4" />
      </MessageAvatar>
      <MessageContent>
        <span role="status" className="sr-only">
          {done ? T.ready : waiting ? T.generating : ''}
        </span>
        <Bubble variant="ghost" aria-busy={!done}>
          <BubbleContent className="space-y-3">
            {waiting ? (
              <Marker>
                <MarkerIcon>
                  <Spinner />
                </MarkerIcon>
                <MarkerContent>
                  <span className="animate-pulse motion-reduce:animate-none">
                    {turn.mode === 'data' ? T.data.thinking : T.thinking}
                  </span>
                </MarkerContent>
              </Marker>
            ) : (
              markdownFences(turn.text).map((part, i) =>
                part.type === 'code' ? (
                  <CodeBlock
                    key={i}
                    code={part.content}
                    language={part.language}
                    streaming={part.open}
                    label={part.language ?? 'code'}
                  >
                    <CodeBlockHeader>
                      <CodeBlockTitle>{part.language ?? 'code'}</CodeBlockTitle>
                      <div className="ml-auto flex items-center gap-1.5">
                        <CodeBlockCopyButton />
                      </div>
                    </CodeBlockHeader>
                  </CodeBlock>
                ) : (
                  <CosmosMarkdown key={i} text={part.content} onNavigate={onNavigate} />
                ),
              )
            )}
            {done && turn.note ? <p className="text-muted-foreground text-xs">{turn.note}</p> : null}
            {done && turn.sources?.length ? (
              <DataSources sources={turn.sources} labels={T} onNavigate={onNavigate} />
            ) : null}
          </BubbleContent>
        </Bubble>
        <MessageFooter className="gap-0.5">
          {done && turn.charged !== undefined ? (
            <span className="pe-1 tabular-nums">
              {turn.mode === 'data'
                ? fill(T.data.charged, { credits: format(turn.charged) })
                : fill(T.charged, {
                    credits: format(turn.charged),
                    available: format(turn.available ?? 0),
                  })}
            </span>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={!done}
            aria-label={copied ? T.copied : T.copy}
            title={copied ? T.copied : T.copy}
            onClick={() => {
              void navigator.clipboard?.writeText?.(turn.text);
              setCopied(true);
            }}
          >
            {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
          </Button>
          {/* resposta pronta com anexo: o arquivo já saiu da memória, então não há como perguntar igual de novo */}
          {turn.files?.some((f) => !f.data) ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={!done || busy}
              aria-label={T.retry}
              title={T.retry}
              onClick={onRetry}
            >
              <RefreshCwIcon aria-hidden="true" />
            </Button>
          )}
        </MessageFooter>
      </MessageContent>
    </Message>
  );
}

/** Fontes da resposta do modo "dados": a chamada exata, o código dela e o widget equivalente. */
function DataSources({
  sources,
  labels: T,
  onNavigate,
}: {
  sources: DataSource[];
  labels: Labels;
  onNavigate: () => void;
}) {
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <span className="text-muted-foreground text-xs font-medium">{T.data.sources}</span>
      <ul className="flex flex-col gap-2">
        {sources.map((s, i) => (
          <li key={i} className="flex flex-col gap-1.5">
            <code className="bg-muted rounded px-1.5 py-0.5 text-xs break-all">
              GET {requestPath(s.request)}
              {requestSearch(s.request)}
            </code>
            <div className="flex flex-wrap gap-1.5">
              <ApiCodeButton request={s.request} labeled />
              {s.widget ? (
                <Link
                  href={`/client/builder/new?cosmos=${encodeURIComponent(s.widget.draft)}`}
                  onClick={onNavigate}
                  className={buttonVariants({ variant: 'outline', size: 'xs' })}
                >
                  {T.data.toWidget}
                </Link>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
