import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import ConfirmModal from '../components/ConfirmModal';
import { isAuthRedirectError, setNavigate } from '../lib/api';
import {
    buildIngestUrl,
    createWebhookSource,
    deleteWebhookSource,
    deleteWebhookSourceSecret,
    listWebhookSources,
    setWebhookSourceSecret,
    updateWebhookSourceName,
    WebhookSourcesApiError,
    type WebhookSource,
} from '../lib/webhookSourcesApi';

const MAX_SOURCE_NAME_LENGTH = 100;
const TOAST_DISMISS_MS = 5000;
const COPIED_FEEDBACK_MS = 2000;

function validateSourceName(rawName: string): { trimmed: string; error: string | null } {
    const trimmed = rawName.trim();
    if (trimmed.length === 0) {
        return { trimmed, error: 'Informe um nome para a fonte.' };
    }
    if ([...trimmed].length > MAX_SOURCE_NAME_LENGTH) {
        return {
            trimmed,
            error: `O nome da fonte deve ter no máximo ${MAX_SOURCE_NAME_LENGTH} caracteres.`,
        };
    }
    return { trimmed, error: null };
}

function formatDateTime(value: string): string {
    return new Date(value).toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function isPlanLimitApiError(err: unknown): boolean {
    return (
        err instanceof WebhookSourcesApiError &&
        (err.code === 'plan_limit_reached' || err.status === 403)
    );
}

function isSigningUnavailableApiError(err: unknown): boolean {
    return (
        err instanceof WebhookSourcesApiError &&
        (err.code === 'signing_unavailable' || err.status === 503)
    );
}

type SecretAction =
    | { type: 'generate'; source: WebhookSource }
    | { type: 'rotate'; source: WebhookSource }
    | { type: 'remove'; source: WebhookSource };

interface RevealedSecretState {
    sourceId: string;
    sourceName: string;
    secret: string;
    action: 'generate' | 'rotate';
}

export default function WebhookSources() {
    const navigate = useNavigate();

    const [sources, setSources] = useState<WebhookSource[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');

    // Create form state
    const [newName, setNewName] = useState('');
    const [createError, setCreateError] = useState('');
    const [isPlanLimitError, setIsPlanLimitError] = useState(false);
    const [isCreating, setIsCreating] = useState(false);

    // Newly created source highlight banner
    const [createdSource, setCreatedSource] = useState<WebhookSource | null>(null);
    const [createdCopied, setCreatedCopied] = useState(false);

    // Per-row copy feedback
    const [copiedRows, setCopiedRows] = useState<Record<string, boolean>>({});

    // Inline rename state
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editingName, setEditingName] = useState('');
    const [renameError, setRenameError] = useState('');
    const [isRenaming, setIsRenaming] = useState(false);

    // Delete modal state
    const [sourceToDelete, setSourceToDelete] = useState<WebhookSource | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);

    // Signing secret one-time reveal banner
    const [revealedSecret, setRevealedSecret] = useState<RevealedSecretState | null>(null);
    const [secretCopied, setSecretCopied] = useState(false);

    // Signing secret confirmation modal state
    const [pendingSecretAction, setPendingSecretAction] = useState<SecretAction | null>(null);
    const [isUpdatingSecret, setIsUpdatingSecret] = useState(false);

    // Toast state
    const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

    const mountedRef = useRef(true);
    const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const createdCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const secretCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const rowCopiedTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

    const showToast = (message: string, type: 'success' | 'error') => {
        if (toastTimerRef.current) {
            clearTimeout(toastTimerRef.current);
        }
        setToast({ message, type });
        toastTimerRef.current = setTimeout(() => {
            if (mountedRef.current) {
                setToast(null);
            }
            toastTimerRef.current = null;
        }, TOAST_DISMISS_MS);
    };

    useEffect(() => {
        setNavigate(navigate);
    }, [navigate]);

    useEffect(() => {
        mountedRef.current = true;
        const rowTimers = rowCopiedTimersRef.current;

        return () => {
            mountedRef.current = false;
            if (toastTimerRef.current) {
                clearTimeout(toastTimerRef.current);
                toastTimerRef.current = null;
            }
            if (createdCopiedTimerRef.current) {
                clearTimeout(createdCopiedTimerRef.current);
                createdCopiedTimerRef.current = null;
            }
            if (secretCopiedTimerRef.current) {
                clearTimeout(secretCopiedTimerRef.current);
                secretCopiedTimerRef.current = null;
            }
            Object.values(rowTimers).forEach(clearTimeout);
            Object.keys(rowTimers).forEach((key) => delete rowTimers[key]);
        };
    }, []);

    useEffect(() => {
        let cancelled = false;

        async function loadSources() {
            try {
                const data = await listWebhookSources();
                if (!cancelled && mountedRef.current) {
                    setSources(data);
                    setLoadError('');
                }
            } catch (err) {
                if (!cancelled && mountedRef.current && !isAuthRedirectError(err)) {
                    setLoadError(
                        err instanceof Error
                            ? err.message
                            : 'Erro ao carregar fontes de webhook.',
                    );
                }
            } finally {
                if (!cancelled && mountedRef.current) {
                    setLoading(false);
                }
            }
        }

        void loadSources();

        return () => {
            cancelled = true;
        };
    }, []);

    const handleDismissCreatedBanner = () => {
        if (createdCopiedTimerRef.current) {
            clearTimeout(createdCopiedTimerRef.current);
            createdCopiedTimerRef.current = null;
        }
        setCreatedSource(null);
        setCreatedCopied(false);
    };

    const handleDismissSecretBanner = () => {
        if (secretCopiedTimerRef.current) {
            clearTimeout(secretCopiedTimerRef.current);
            secretCopiedTimerRef.current = null;
        }
        setRevealedSecret(null);
        setSecretCopied(false);
    };

    const handleCopySecret = async () => {
        if (!revealedSecret) return;
        try {
            if (!navigator.clipboard?.writeText) {
                throw new Error('Clipboard API indisponível');
            }
            await navigator.clipboard.writeText(revealedSecret.secret);
            if (!mountedRef.current) return;
            setSecretCopied(true);
            if (secretCopiedTimerRef.current) {
                clearTimeout(secretCopiedTimerRef.current);
            }
            secretCopiedTimerRef.current = setTimeout(() => {
                if (mountedRef.current) {
                    setSecretCopied(false);
                }
                secretCopiedTimerRef.current = null;
            }, COPIED_FEEDBACK_MS);
        } catch {
            if (mountedRef.current) {
                showToast('Não foi possível copiar o secret para a área de transferência.', 'error');
            }
        }
    };

    const handleCopyCreatedUrl = async () => {
        if (!createdSource) return;
        const url = buildIngestUrl(createdSource.ingest_path);
        try {
            if (!navigator.clipboard?.writeText) {
                throw new Error('Clipboard API indisponível');
            }
            await navigator.clipboard.writeText(url);
            if (!mountedRef.current) return;
            setCreatedCopied(true);
            if (createdCopiedTimerRef.current) {
                clearTimeout(createdCopiedTimerRef.current);
            }
            createdCopiedTimerRef.current = setTimeout(() => {
                if (mountedRef.current) {
                    setCreatedCopied(false);
                }
                createdCopiedTimerRef.current = null;
            }, COPIED_FEEDBACK_MS);
        } catch {
            if (mountedRef.current) {
                showToast('Não foi possível copiar a URL para a área de transferência.', 'error');
            }
        }
    };

    const handleCopyRowUrl = async (source: WebhookSource) => {
        const url = buildIngestUrl(source.ingest_path);
        try {
            if (!navigator.clipboard?.writeText) {
                throw new Error('Clipboard API indisponível');
            }
            await navigator.clipboard.writeText(url);
            if (!mountedRef.current) return;

            setCopiedRows((prev) => ({ ...prev, [source.id]: true }));
            if (rowCopiedTimersRef.current[source.id]) {
                clearTimeout(rowCopiedTimersRef.current[source.id]);
            }
            rowCopiedTimersRef.current[source.id] = setTimeout(() => {
                if (mountedRef.current) {
                    setCopiedRows((prev) => {
                        const next = { ...prev };
                        delete next[source.id];
                        return next;
                    });
                }
                delete rowCopiedTimersRef.current[source.id];
            }, COPIED_FEEDBACK_MS);
        } catch {
            if (mountedRef.current) {
                showToast('Não foi possível copiar a URL para a área de transferência.', 'error');
            }
        }
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        setCreateError('');
        setIsPlanLimitError(false);

        const { trimmed, error } = validateSourceName(newName);
        if (error) {
            setCreateError(error);
            return;
        }

        setIsCreating(true);
        try {
            const created = await createWebhookSource(trimmed);
            if (!mountedRef.current) return;

            setSources((prev) => [created, ...prev]);
            setNewName('');
            if (createdCopiedTimerRef.current) {
                clearTimeout(createdCopiedTimerRef.current);
                createdCopiedTimerRef.current = null;
            }
            setCreatedSource(created);
            setCreatedCopied(false);
        } catch (err) {
            if (!mountedRef.current || isAuthRedirectError(err)) return;

            if (isPlanLimitApiError(err)) {
                setIsPlanLimitError(true);
                setCreateError(
                    'Limite de fontes de webhook do seu plano atingido. Faça upgrade para criar mais fontes.',
                );
                return;
            }

            setCreateError(
                err instanceof Error ? err.message : 'Erro ao criar fonte de webhook.',
            );
        } finally {
            if (mountedRef.current) {
                setIsCreating(false);
            }
        }
    };

    const handleStartRename = (source: WebhookSource) => {
        setEditingId(source.id);
        setEditingName(source.name);
        setRenameError('');
    };

    const handleCancelRename = () => {
        setEditingId(null);
        setEditingName('');
        setRenameError('');
    };

    const handleSaveRename = async (sourceId: string) => {
        setRenameError('');
        const { trimmed, error } = validateSourceName(editingName);
        if (error) {
            setRenameError(error);
            return;
        }

        setIsRenaming(true);
        try {
            const updated = await updateWebhookSourceName(sourceId, trimmed);
            if (!mountedRef.current) return;

            setSources((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item)),
            );
            setCreatedSource((prev) => (prev && prev.id === updated.id ? updated : prev));
            setRevealedSecret((prev) =>
                prev && prev.sourceId === updated.id
                    ? { ...prev, sourceName: updated.name }
                    : prev,
            );
            setEditingId(null);
            setEditingName('');
            setRenameError('');
            showToast('Fonte renomeada com sucesso.', 'success');
        } catch (err) {
            if (!mountedRef.current || isAuthRedirectError(err)) return;

            setRenameError(
                err instanceof Error ? err.message : 'Erro ao renomear fonte de webhook.',
            );
        } finally {
            if (mountedRef.current) {
                setIsRenaming(false);
            }
        }
    };

    const handleConfirmDelete = async () => {
        if (!sourceToDelete) return;
        const target = sourceToDelete;

        setIsDeleting(true);
        try {
            await deleteWebhookSource(target.id);
            if (!mountedRef.current) return;

            setSources((prev) => prev.filter((item) => item.id !== target.id));
            if (createdSource?.id === target.id) {
                handleDismissCreatedBanner();
            }
            if (revealedSecret?.sourceId === target.id) {
                handleDismissSecretBanner();
            }
            if (editingId === target.id) {
                handleCancelRename();
            }
            setSourceToDelete(null);
            showToast('Fonte de webhook excluída com sucesso.', 'success');
        } catch (err) {
            if (!mountedRef.current || isAuthRedirectError(err)) return;

            setSourceToDelete(null);
            const message = err instanceof Error ? err.message : 'Erro desconhecido';
            showToast(`Erro ao excluir fonte: ${message}`, 'error');
        } finally {
            if (mountedRef.current) {
                setIsDeleting(false);
            }
        }
    };

    const handleConfirmSecretAction = async () => {
        if (!pendingSecretAction) return;
        const { type, source: target } = pendingSecretAction;

        setIsUpdatingSecret(true);
        try {
            if (type === 'remove') {
                await deleteWebhookSourceSecret(target.id);
                if (!mountedRef.current) return;

                setSources((prev) =>
                    prev.map((item) =>
                        item.id === target.id
                            ? { ...item, has_secret: false, secret_updated_at: null }
                            : item,
                    ),
                );
                setCreatedSource((prev) =>
                    prev && prev.id === target.id
                        ? { ...prev, has_secret: false, secret_updated_at: null }
                        : prev,
                );
                if (revealedSecret?.sourceId === target.id) {
                    handleDismissSecretBanner();
                }
                setPendingSecretAction(null);
                showToast('Secret de assinatura removido com sucesso.', 'success');
            } else {
                const result = await setWebhookSourceSecret(target.id);
                if (!mountedRef.current) return;

                setSources((prev) =>
                    prev.map((item) =>
                        item.id === target.id
                            ? {
                                  ...item,
                                  has_secret: result.has_secret,
                                  secret_updated_at: result.secret_updated_at,
                              }
                            : item,
                    ),
                );
                setCreatedSource((prev) =>
                    prev && prev.id === target.id
                        ? {
                              ...prev,
                              has_secret: result.has_secret,
                              secret_updated_at: result.secret_updated_at,
                          }
                        : prev,
                );
                if (secretCopiedTimerRef.current) {
                    clearTimeout(secretCopiedTimerRef.current);
                    secretCopiedTimerRef.current = null;
                }
                setRevealedSecret({
                    sourceId: target.id,
                    sourceName: target.name,
                    secret: result.secret,
                    action: type,
                });
                setSecretCopied(false);
                setPendingSecretAction(null);
            }
        } catch (err) {
            if (!mountedRef.current || isAuthRedirectError(err)) return;

            setPendingSecretAction(null);
            if (isSigningUnavailableApiError(err)) {
                showToast(
                    'A assinatura HMAC está indisponível no servidor no momento.',
                    'error',
                );
                return;
            }

            const message = err instanceof Error ? err.message : 'Erro desconhecido';
            const actionLabel =
                type === 'remove'
                    ? 'remover secret'
                    : type === 'rotate'
                      ? 'rotacionar secret'
                      : 'gerar secret';
            showToast(`Erro ao ${actionLabel}: ${message}`, 'error');
        } finally {
            if (mountedRef.current) {
                setIsUpdatingSecret(false);
            }
        }
    };

    const secretModalConfig = (() => {
        if (!pendingSecretAction) {
            return {
                title: '',
                description: '',
                confirmText: 'Confirmar',
                variant: 'primary' as const,
            };
        }
        const { type, source } = pendingSecretAction;
        if (type === 'generate') {
            return {
                title: 'Gerar secret de assinatura',
                description: `Tem certeza que deseja gerar um secret HMAC para a fonte "${source.name}"? Envios sem o header X-Webhook-Signature para /in/${source.source_id} passarão a retornar 401 imediatamente.`,
                confirmText: 'Gerar secret',
                variant: 'primary' as const,
            };
        }
        if (type === 'rotate') {
            return {
                title: 'Rotacionar secret de assinatura',
                description: `Tem certeza que deseja rotacionar o secret HMAC da fonte "${source.name}"? O secret atual será invalidado imediatamente.`,
                confirmText: 'Rotacionar',
                variant: 'danger' as const,
            };
        }
        return {
            title: 'Remover secret de assinatura',
            description: `Tem certeza que deseja remover o secret HMAC da fonte "${source.name}"? A verificação HMAC será desativada e envios sem assinatura voltarão a ser aceitos.`,
            confirmText: 'Remover',
            variant: 'danger' as const,
        };
    })();

    const createdIngestUrl = createdSource ? buildIngestUrl(createdSource.ingest_path) : '';

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                    Fontes de Webhook
                </h1>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Crie URLs dedicadas de ingestão para receber eventos de serviços externos.
                </p>
            </div>

            {/* Toast Notification */}
            {toast && (
                <div
                    className={`p-4 rounded-md border text-sm ${
                        toast.type === 'success'
                            ? 'bg-green-50 border-green-200 text-green-700 dark:bg-green-900/20 dark:border-green-800 dark:text-green-300'
                            : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300'
                    }`}
                    role="alert"
                >
                    {toast.message}
                </div>
            )}

            {/* Create Source Card */}
            <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 p-6">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white mb-4">
                    Nova fonte de webhook
                </h2>

                {createError && (
                    <div
                        className="mb-4 p-4 bg-red-50 border border-red-200 rounded-md text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300 text-sm"
                        role="alert"
                    >
                        <p>{createError}</p>
                        {isPlanLimitError && (
                            <div className="mt-2">
                                <Link
                                    to="/billing"
                                    className="underline font-semibold text-indigo-700 dark:text-indigo-300 hover:text-indigo-900 dark:hover:text-indigo-200"
                                >
                                    Fazer upgrade do plano →
                                </Link>
                            </div>
                        )}
                    </div>
                )}

                <form onSubmit={handleCreate} noValidate className="flex flex-col sm:flex-row sm:items-end gap-3">
                    <div className="flex-1">
                        <label
                            htmlFor="webhook-source-name"
                            className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1"
                        >
                            Nome da fonte
                        </label>
                        <input
                            id="webhook-source-name"
                            type="text"
                            value={newName}
                            onChange={(e) => {
                                setNewName(e.target.value);
                                if (createError) {
                                    setCreateError('');
                                    setIsPlanLimitError(false);
                                }
                            }}
                            placeholder="Ex: Stripe Produção"
                            disabled={isCreating}
                            className="w-full px-4 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500 dark:bg-slate-700 dark:border-slate-600 dark:text-white dark:placeholder-slate-400 disabled:opacity-50"
                        />
                    </div>
                    <button
                        type="submit"
                        disabled={isCreating}
                        className="px-6 py-2 bg-indigo-600 text-white font-medium rounded-md hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
                    >
                        {isCreating ? 'Criando...' : 'Criar Fonte'}
                    </button>
                </form>
            </div>

            {/* Newly Created Source URL Banner */}
            {createdSource && (
                <div
                    className="bg-green-50 border-l-4 border-green-500 p-4 rounded-md dark:bg-green-900/20 dark:border-green-800"
                    role="status"
                    aria-label="Fonte de webhook criada"
                >
                    <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                            <h3 className="text-sm font-medium text-green-800 dark:text-green-300">
                                Fonte criada com sucesso!
                            </h3>
                            <p className="mt-1 text-sm text-green-700 dark:text-green-300">
                                Use a URL de ingestão abaixo para enviar eventos para{' '}
                                <span className="font-semibold">{createdSource.name}</span>:
                            </p>
                            <div className="flex items-center gap-2 mt-2">
                                <code className="block flex-1 p-2 bg-green-100 rounded text-slate-800 font-mono text-xs break-all dark:bg-green-900/30 dark:text-green-100">
                                    {createdIngestUrl}
                                </code>
                                <button
                                    type="button"
                                    onClick={() => void handleCopyCreatedUrl()}
                                    className="px-3 py-1.5 text-xs font-medium rounded bg-green-200 text-green-800 hover:bg-green-300 dark:bg-green-800 dark:text-green-100 dark:hover:bg-green-700 transition-colors shrink-0"
                                >
                                    {createdCopied ? 'Copiado!' : 'Copiar'}
                                </button>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={handleDismissCreatedBanner}
                            className="px-2.5 py-1 text-xs font-medium rounded border border-green-300 text-green-800 hover:bg-green-100 dark:border-green-700 dark:text-green-200 dark:hover:bg-green-900/40 transition-colors shrink-0"
                        >
                            Dispensar
                        </button>
                    </div>
                </div>
            )}

            {/* One-time Signing Secret Banner */}
            {revealedSecret && (
                <div
                    className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-md dark:bg-amber-900/20 dark:border-amber-700"
                    role="status"
                    aria-label="Secret de assinatura HMAC"
                >
                    <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                            <h3 className="text-sm font-medium text-amber-900 dark:text-amber-200">
                                {revealedSecret.action === 'rotate'
                                    ? `Secret de assinatura rotacionado para ${revealedSecret.sourceName}`
                                    : `Secret de assinatura gerado para ${revealedSecret.sourceName}`}
                            </h3>
                            <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">
                                Copie e guarde este secret agora. Por segurança, ele é exibido apenas uma vez e não poderá ser visualizado novamente.
                            </p>
                            <div className="flex items-center gap-2 mt-2">
                                <code className="block flex-1 p-2 bg-amber-100 rounded text-slate-900 font-mono text-xs break-all dark:bg-amber-900/40 dark:text-amber-100">
                                    {revealedSecret.secret}
                                </code>
                                <button
                                    type="button"
                                    onClick={() => void handleCopySecret()}
                                    className="px-3 py-1.5 text-xs font-medium rounded bg-amber-200 text-amber-900 hover:bg-amber-300 dark:bg-amber-800 dark:text-amber-100 dark:hover:bg-amber-700 transition-colors shrink-0"
                                >
                                    {secretCopied ? 'Copiado!' : 'Copiar'}
                                </button>
                            </div>
                            <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                                Assine cada requisição com o header{' '}
                                <code className="font-mono px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40">
                                    X-Webhook-Signature: sha256=&lt;hmac_hex&gt;
                                </code>{' '}
                                calculado sobre o body bruto.
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={handleDismissSecretBanner}
                            className="px-2.5 py-1 text-xs font-medium rounded border border-amber-300 text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/40 transition-colors shrink-0"
                        >
                            Dispensar
                        </button>
                    </div>
                </div>
            )}

            {/* Load Error Banner */}
            {loadError && (
                <div
                    className="p-4 bg-red-50 border border-red-200 rounded-md text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300 text-sm"
                    role="alert"
                >
                    {loadError}
                </div>
            )}

            {/* Sources Table */}
            <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700" role="table">
                        <thead className="bg-slate-50 dark:bg-slate-900/50">
                            <tr>
                                <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                    Nome
                                </th>
                                <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                    URL de Ingestão
                                </th>
                                <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                    Assinatura
                                </th>
                                <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                    Criada em
                                </th>
                                <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                    Ações
                                </th>
                            </tr>
                        </thead>
                        <tbody className="bg-white dark:bg-slate-800 divide-y divide-slate-200 dark:divide-slate-700">
                            {loading ? (
                                <tr>
                                    <td
                                        colSpan={5}
                                        className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                                    >
                                        Carregando fontes de webhook...
                                    </td>
                                </tr>
                            ) : sources.length === 0 ? (
                                <tr>
                                    <td
                                        colSpan={5}
                                        className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                                    >
                                        Nenhuma fonte de webhook cadastrada. Crie uma fonte acima para começar.
                                    </td>
                                </tr>
                            ) : (
                                sources.map((source) => {
                                    const ingestUrl = buildIngestUrl(source.ingest_path);
                                    const isEditing = editingId === source.id;
                                    const isCopied = Boolean(copiedRows[source.id]);

                                    return (
                                        <tr
                                            key={source.id}
                                            className="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors"
                                        >
                                            <td className="px-4 py-3 align-top">
                                                {isEditing ? (
                                                    <div className="space-y-2 min-w-[200px]">
                                                        <input
                                                            type="text"
                                                            aria-label="Novo nome da fonte"
                                                            value={editingName}
                                                            onChange={(e) => setEditingName(e.target.value)}
                                                            disabled={isRenaming}
                                                            className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500 dark:bg-slate-700 dark:border-slate-600 dark:text-white disabled:opacity-50"
                                                        />
                                                        {renameError && (
                                                            <p
                                                                className="text-xs text-red-600 dark:text-red-400"
                                                                role="alert"
                                                            >
                                                                {renameError}
                                                            </p>
                                                        )}
                                                        <div className="flex items-center gap-2">
                                                            <button
                                                                type="button"
                                                                onClick={() => void handleSaveRename(source.id)}
                                                                disabled={isRenaming}
                                                                className="px-3 py-1 text-xs font-medium rounded bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                                                            >
                                                                {isRenaming ? 'Salvando...' : 'Salvar'}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={handleCancelRename}
                                                                disabled={isRenaming}
                                                                className="px-3 py-1 text-xs font-medium rounded border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
                                                            >
                                                                Cancelar
                                                            </button>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="text-sm font-medium text-slate-900 dark:text-white">
                                                        {source.name}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                <div className="flex items-start gap-2">
                                                    <code className="text-xs text-slate-900 dark:text-slate-100 font-mono break-all">
                                                        {ingestUrl}
                                                    </code>
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleCopyRowUrl(source)}
                                                        className="px-2.5 py-1 text-xs font-medium rounded bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600 transition-colors shrink-0"
                                                    >
                                                        {isCopied ? 'Copiado!' : 'Copiar'}
                                                    </button>
                                                </div>
                                                <div
                                                    className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono"
                                                    title={`Source ID: ${source.source_id}`}
                                                >
                                                    {source.source_id}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 align-top">
                                                {source.has_secret ? (
                                                    <div className="space-y-1.5">
                                                        <div>
                                                            <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300">
                                                                HMAC ativo
                                                            </span>
                                                        </div>
                                                        {source.secret_updated_at && (
                                                            <div className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                                                Atualizado em {formatDateTime(source.secret_updated_at)}
                                                            </div>
                                                        )}
                                                        <div className="flex items-center gap-3 text-xs font-medium">
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setPendingSecretAction({
                                                                        type: 'rotate',
                                                                        source,
                                                                    })
                                                                }
                                                                className="text-amber-700 hover:text-amber-900 dark:text-amber-400 dark:hover:text-amber-300 transition-colors"
                                                            >
                                                                Rotacionar
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setPendingSecretAction({
                                                                        type: 'remove',
                                                                        source,
                                                                    })
                                                                }
                                                                className="text-red-600 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300 transition-colors"
                                                            >
                                                                Remover
                                                            </button>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="space-y-1.5">
                                                        <div>
                                                            <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300">
                                                                Sem assinatura
                                                            </span>
                                                        </div>
                                                        <div>
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setPendingSecretAction({
                                                                        type: 'generate',
                                                                        source,
                                                                    })
                                                                }
                                                                className="text-xs font-medium text-indigo-600 hover:text-indigo-900 dark:text-indigo-400 dark:hover:text-indigo-300 transition-colors"
                                                            >
                                                                Gerar secret
                                                            </button>
                                                        </div>
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-4 py-3 whitespace-nowrap align-top text-xs text-slate-500 dark:text-slate-400">
                                                {formatDateTime(source.created_at)}
                                            </td>
                                            <td className="px-4 py-3 whitespace-nowrap align-top text-right">
                                                <div className="inline-flex items-center gap-3 text-xs font-medium">
                                                    {!isEditing && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleStartRename(source)}
                                                            className="text-indigo-600 hover:text-indigo-900 dark:text-indigo-400 dark:hover:text-indigo-300 transition-colors"
                                                        >
                                                            Renomear
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => setSourceToDelete(source)}
                                                        className="text-red-600 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300 transition-colors"
                                                    >
                                                        Excluir
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Delete Confirmation Modal */}
            <ConfirmModal
                isOpen={sourceToDelete !== null}
                onClose={() => {
                    if (!isDeleting) {
                        setSourceToDelete(null);
                    }
                }}
                onConfirm={() => void handleConfirmDelete()}
                title="Excluir fonte de webhook"
                description={
                    sourceToDelete
                        ? `Tem certeza que deseja excluir a fonte "${sourceToDelete.name}"? Novos envios para /in/${sourceToDelete.source_id} passarão a retornar 404 imediatamente.`
                        : ''
                }
                confirmText="Excluir"
                cancelText="Cancelar"
                isLoading={isDeleting}
                variant="danger"
            />

            {/* Signing Secret Confirmation Modal */}
            <ConfirmModal
                isOpen={pendingSecretAction !== null}
                onClose={() => {
                    if (!isUpdatingSecret) {
                        setPendingSecretAction(null);
                    }
                }}
                onConfirm={() => void handleConfirmSecretAction()}
                title={secretModalConfig.title}
                description={secretModalConfig.description}
                confirmText={secretModalConfig.confirmText}
                cancelText="Cancelar"
                isLoading={isUpdatingSecret}
                variant={secretModalConfig.variant}
            />
        </div>
    );
}
