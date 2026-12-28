// Supported webhook events with descriptions
const WEBHOOK_EVENTS = [
    { value: 'bookmark.created', label: 'bookmark.created', description: 'Criação de bookmark (POST /bookmarks)' },
    { value: 'bookmark.updated', label: 'bookmark.updated', description: 'Atualização de bookmark (PUT /bookmarks/{id})' },
    { value: 'bookmark.deleted', label: 'bookmark.deleted', description: 'Exclusão de bookmark (DELETE /bookmarks/{id})' },
    { value: 'bookmark.tag.added', label: 'bookmark.tag.added', description: 'Tag anexada a bookmark (POST /bookmarks/{id}/tags/{tagID})' },
    { value: 'bookmark.tag.removed', label: 'bookmark.tag.removed', description: 'Tag removida de bookmark (DELETE /bookmarks/{id}/tags/{tagID})' },
] as const;

type WebhookEventValue = typeof WEBHOOK_EVENTS[number]['value'];

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isAuthRedirectError } from '../lib/api';
import webhooksApi, {
    safeJson,
    fetchDeliveries,
    fetchDeliveryAttempts,
    resendDelivery,
    WebhooksApiError,
    type Delivery,
    type DeliveryAttempt,
} from '../lib/webhooksApi';

const RESENDABLE_STATUSES: ReadonlySet<Delivery['status']> = new Set(['dead', 'succeeded']);
const TERMINAL_DELIVERY_STATUSES: ReadonlySet<Delivery['status']> = new Set(['succeeded', 'dead']);
const ACTIVE_DELIVERY_STATUSES: ReadonlySet<Delivery['status']> = new Set(['pending', 'queued', 'in_flight']);
const DELIVERY_POLL_INTERVAL_MS = 1500;
const MAX_DELIVERY_POLL_ATTEMPTS = 10;

function formatDateTimeWithSeconds(value: string): string {
    return new Date(value).toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
}

function formatDurationMs(durationMs: number): string {
    return `${durationMs} ms`;
}
import ConfirmModal from '../components/ConfirmModal';

interface Webhook {
    id: string;
    url: string;
    subscriptions: string[];
    secret: string;
    status: 'active' | 'inactive';
    created_at: string;
    updated_at: string;
    last_delivery_status?: 'succeeded' | 'pending' | 'queued' | 'in_flight' | 'dead' | null;
}

export default function Webhooks() {
    const navigate = useNavigate();
    const [webhooks, setWebhooks] = useState<Webhook[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [showModal, setShowModal] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [modalError, setModalError] = useState('');
    const [isPlanLimitError, setIsPlanLimitError] = useState(false);
    const [newUrl, setNewUrl] = useState('');
    const [newEvents, setNewEvents] = useState<WebhookEventValue[]>(WEBHOOK_EVENTS.map(e => e.value));
    const [createdWebhookSecret, setCreatedWebhookSecret] = useState<string | null>(null);
    const [createdSecretCopied, setCreatedSecretCopied] = useState(false);

    // Toast notification state
    const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

    // Delivery history modal state
    const [showDeliveriesModal, setShowDeliveriesModal] = useState(false);
    const [selectedWebhook, setSelectedWebhook] = useState<Webhook | null>(null);
    const [deliveries, setDeliveries] = useState<Delivery[]>([]);
    const [deliveriesLoading, setDeliveriesLoading] = useState(false);
    const [deliveriesError, setDeliveriesError] = useState('');
    const [deliveriesRefreshError, setDeliveriesRefreshError] = useState('');
    const [resendingIds, setResendingIds] = useState<Record<string, boolean>>({});
    const [resendFeedback, setResendFeedback] = useState<{
        message: string;
        type: 'success' | 'error' | 'info';
        deliveryId?: string;
    } | null>(null);
    const [selectedDeliveryId, setSelectedDeliveryId] = useState<string | null>(null);
    const [deliveryAttempts, setDeliveryAttempts] = useState<DeliveryAttempt[]>([]);
    const [attemptsLoading, setAttemptsLoading] = useState(false);
    const [refreshingDetails, setRefreshingDetails] = useState(false);
    const [attemptsError, setAttemptsError] = useState('');
    const activeWebhookIdRef = useRef<string | null>(null);
    const selectedDeliveryIdRef = useRef<string | null>(null);
    const deliveriesRequestIdRef = useRef(0);
    const attemptsRequestIdRef = useRef(0);
    const detailsRefreshIdRef = useRef(0);
    const pollAttemptsRef = useRef(0);
    const mountedRef = useRef(true);
    const secretCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const testPollTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
    const testPollAttemptsRef = useRef<Record<string, number>>({});

    // Test event state
    const [testLoading, setTestLoading] = useState<Record<string, boolean>>({});

    // Delete confirmation modal state
    const [showDeleteConfirmModal, setShowDeleteConfirmModal] = useState(false);
    const [webhookIdToDelete, setWebhookIdToDelete] = useState<string | null>(null);
    const [deleting, setDeleting] = useState(false);

    // Set navigate for global 401 redirect
    webhooksApi.setNavigate(navigate);

    const fetchWebhooks = async () => {
        try {
            const res = await webhooksApi.get('/webhooks');
            if (!res.ok) {
                const errorData = await safeJson(res);
                const errorMessage = typeof errorData === 'object' && errorData && 'message' in errorData
                    ? String(errorData.message)
                    : `Error ${res.status}: ${res.statusText}`;
                throw new Error(errorMessage);
            }
            const data = await safeJson<Webhook[]>(res);
            setWebhooks(Array.isArray(data) ? data : []);
        } catch (err) {
            if (err instanceof Error && !isAuthRedirectError(err)) {
                setError(err.message);
            }
        } finally {
            setLoading(false);
        }
    };

    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { fetchWebhooks(); }, []);

    useEffect(() => {
        mountedRef.current = true;
        const timers = testPollTimersRef.current;
        return () => {
            mountedRef.current = false;
            if (secretCopiedTimerRef.current) {
                clearTimeout(secretCopiedTimerRef.current);
                secretCopiedTimerRef.current = null;
            }
            Object.values(timers).forEach(clearTimeout);
            Object.keys(timers).forEach(key => delete timers[key]);
        };
    }, []);

    const syncLastDeliveryStatus = useCallback((endpointId: string, list: Delivery[]) => {
        if (list.length === 0) return;
        let latest = list[0];
        let latestTime = Date.parse(latest.created_at) || 0;
        for (let i = 1; i < list.length; i += 1) {
            const candidateTime = Date.parse(list[i].created_at) || 0;
            if (candidateTime > latestTime) {
                latest = list[i];
                latestTime = candidateTime;
            }
        }
        const latestStatus = latest.status;
        setWebhooks(prev => {
            const index = prev.findIndex(w => w.id === endpointId);
            if (index === -1 || prev[index].last_delivery_status === latestStatus) {
                return prev;
            }
            const next = [...prev];
            next[index] = { ...next[index], last_delivery_status: latestStatus };
            return next;
        });
    }, []);

    const scheduleWebhookRefresh = (webhookId: string, resetAttempts = true) => {
        if (resetAttempts) {
            testPollAttemptsRef.current[webhookId] = 0;
        }
        const existingTimer = testPollTimersRef.current[webhookId];
        if (existingTimer) {
            clearTimeout(existingTimer);
        }
        if ((testPollAttemptsRef.current[webhookId] ?? 0) >= MAX_DELIVERY_POLL_ATTEMPTS) {
            delete testPollTimersRef.current[webhookId];
            delete testPollAttemptsRef.current[webhookId];
            return;
        }
        testPollTimersRef.current[webhookId] = setTimeout(async () => {
            delete testPollTimersRef.current[webhookId];
            if (!mountedRef.current) return;
            testPollAttemptsRef.current[webhookId] = (testPollAttemptsRef.current[webhookId] ?? 0) + 1;
            try {
                const res = await webhooksApi.get('/webhooks');
                if (!res.ok) return;
                const data = await safeJson<Webhook[]>(res);
                if (!mountedRef.current || !Array.isArray(data)) return;
                setWebhooks(data);
                const target = data.find(w => w.id === webhookId);
                const isFinal =
                    target?.last_delivery_status === 'succeeded' ||
                    target?.last_delivery_status === 'dead';
                if (target && !isFinal) {
                    scheduleWebhookRefresh(webhookId, false);
                } else {
                    delete testPollAttemptsRef.current[webhookId];
                }
            } catch {
                // Atualização silenciosa em background; 401 segue no interceptor global
                if (mountedRef.current) {
                    delete testPollAttemptsRef.current[webhookId];
                }
            }
        }, DELIVERY_POLL_INTERVAL_MS);
    };

    // Auto-dismiss toast after 5 seconds
    useEffect(() => {
        if (toast) {
            const timer = setTimeout(() => setToast(null), 5000);
            return () => clearTimeout(timer);
        }
    }, [toast]);

    const handleTestEvent = async (webhookId: string) => {
        setTestLoading(prev => ({ ...prev, [webhookId]: true }));
        setToast(null);

        try {
            // Try the standard test endpoint - POST /webhooks/{id}/test
            const res = await webhooksApi.post(`/webhooks/${webhookId}/test`, {
                event: 'webhook.test',
                timestamp: new Date().toISOString(),
                data: { test: true, message: 'Evento de teste enviado do dashboard' }
            });

            if (!res.ok) {
                // If /test endpoint doesn't exist, try /events endpoint
                if (res.status === 404) {
                    const res2 = await webhooksApi.post('/webhooks/events', {
                        endpoint_id: webhookId,
                        event: 'webhook.test',
                        timestamp: new Date().toISOString(),
                        data: { test: true, message: 'Evento de teste enviado do dashboard' }
                    });
                    if (!res2.ok) {
                        const errorData = await safeJson(res2);
                        const errorMessage = typeof errorData === 'object' && errorData && 'message' in errorData ? String(errorData.message) : `Error ${res2.status}: ${res2.statusText}`;
                        throw new Error(errorMessage);
                    }
                    setToast({ message: 'Evento de teste enviado com sucesso. Verifique o histórico de entregas ou o seu endpoint.', type: 'success' });
                    fetchWebhooks();
                    scheduleWebhookRefresh(webhookId);
                    return;
                }
                const errorData = await safeJson(res);
                const errorMessage = typeof errorData === 'object' && errorData && 'message' in errorData ? String(errorData.message) : `Error ${res.status}: ${res.statusText}`;
                throw new Error(errorMessage);
            }

            setToast({ message: 'Evento de teste enviado com sucesso. Verifique o histórico de entregas ou o seu endpoint.', type: 'success' });
            fetchWebhooks();
            scheduleWebhookRefresh(webhookId);
        } catch (err) {
            if (err instanceof Error && !isAuthRedirectError(err)) {
                const errorMessage = err.message;
                setToast({ message: `Erro ao enviar evento de teste: ${errorMessage}`, type: 'error' });
                console.error('Test event failed:', err);
            }
        } finally {
            setTestLoading(prev => ({ ...prev, [webhookId]: false }));
        }
    };

    const handleDismissWebhookSecret = () => {
        if (secretCopiedTimerRef.current) {
            clearTimeout(secretCopiedTimerRef.current);
            secretCopiedTimerRef.current = null;
        }
        setCreatedWebhookSecret(null);
        setCreatedSecretCopied(false);
    };

    const handleCopyWebhookSecret = async () => {
        if (!createdWebhookSecret) return;
        try {
            await navigator.clipboard.writeText(createdWebhookSecret);
            setCreatedSecretCopied(true);
            if (secretCopiedTimerRef.current) {
                clearTimeout(secretCopiedTimerRef.current);
            }
            secretCopiedTimerRef.current = setTimeout(() => {
                setCreatedSecretCopied(false);
                secretCopiedTimerRef.current = null;
            }, 2000);
        } catch {
            setToast({ message: 'Erro ao copiar segredo do webhook', type: 'error' });
        }
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setModalError('');
        setIsPlanLimitError(false);

        // Validate at least one event is selected
        if (newEvents.length === 0) {
            setModalError('Selecione pelo menos um evento para o webhook');
            return;
        }

        setIsSubmitting(true);

        try {
            const res = await webhooksApi.post('/webhooks', {
                url: newUrl,
                subscriptions: newEvents,
                // secret is generated by the backend, not provided by frontend
            });

            if (!res.ok) {
                const errorData = await safeJson(res);
                const errorMessage = typeof errorData === 'object' && errorData && 'message' in errorData ? String(errorData.message) : 'Failed to create webhook';

                // Handle 403 - plan limit reached
                if (res.status === 403) {
                    setIsPlanLimitError(true);
                    setModalError('Limite de webhooks do plano atingido.');
                    setIsSubmitting(false);
                    throw new Error('plan_limit_reached');
                }

                throw new Error(errorMessage);
            }

            const data = await safeJson<Webhook>(res);
            // Use functional update to avoid stale closure
            setWebhooks(prev => [data, ...prev]);

            if (typeof data.secret === 'string' && data.secret.trim()) {
                if (secretCopiedTimerRef.current) {
                    clearTimeout(secretCopiedTimerRef.current);
                    secretCopiedTimerRef.current = null;
                }
                setCreatedWebhookSecret(data.secret);
                setCreatedSecretCopied(false);
            }

            setShowModal(false);
            setNewUrl('');
            setNewEvents(WEBHOOK_EVENTS.map(e => e.value));
        } catch (err) {
            // Ensure ANY error is displayed on screen (only for non-403 errors)
            if (err instanceof Error && !isAuthRedirectError(err) && err.message !== 'plan_limit_reached') {
                const errorMessage = err.message;
                setModalError(errorMessage);
                // Also log to console for debugging
                console.error('Webhook creation failed:', err);
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = (id: string) => {
        setWebhookIdToDelete(id);
        setShowDeleteConfirmModal(true);
    };

    const handleConfirmDelete = async () => {
        if (!webhookIdToDelete) return;

        setDeleting(true);
        setShowDeleteConfirmModal(false);

        try {
            const res = await webhooksApi.delete(`/webhooks/${webhookIdToDelete}`);
            if (!res.ok) {
                const errorData = await safeJson(res);
                const errorMessage = typeof errorData === 'object' && errorData && 'message' in errorData ? String(errorData.message) : 'Failed to delete';
                throw new Error(errorMessage);
            }
            setWebhooks(prev => prev.filter(w => w.id !== webhookIdToDelete));
            setToast({ message: 'Webhook excluído com sucesso.', type: 'success' });
        } catch (err) {
            if (!isAuthRedirectError(err)) {
                setError(err instanceof Error ? err.message : 'Unknown error');
                setToast({ message: `Erro ao excluir webhook: ${err instanceof Error ? err.message : 'Unknown error'}`, type: 'error' });
            }
        } finally {
            setDeleting(false);
            setWebhookIdToDelete(null);
        }
    };

    const handleCancelDelete = () => {
        setShowDeleteConfirmModal(false);
        setWebhookIdToDelete(null);
    };

    const applyDeliveriesUpdate = useCallback((endpointId: string, nextDeliveries: Delivery[]) => {
        setDeliveriesRefreshError('');
        setDeliveries(nextDeliveries);
        syncLastDeliveryStatus(endpointId, nextDeliveries);
        setResendFeedback(prev => {
            if (!prev || prev.type !== 'success' || !prev.deliveryId) {
                return prev;
            }
            const tracked = nextDeliveries.find(d => d.id === prev.deliveryId);
            if (tracked && TERMINAL_DELIVERY_STATUSES.has(tracked.status)) {
                return null;
            }
            return prev;
        });
    }, [syncLastDeliveryStatus]);

    const resetDeliveryDetails = useCallback(() => {
        selectedDeliveryIdRef.current = null;
        attemptsRequestIdRef.current += 1;
        detailsRefreshIdRef.current += 1;
        setSelectedDeliveryId(null);
        setDeliveryAttempts([]);
        setAttemptsError('');
        setDeliveriesRefreshError('');
        setAttemptsLoading(false);
        setRefreshingDetails(false);
    }, []);

    const loadDeliveryAttempts = useCallback(async (
        deliveryId: string,
        options?: { preserveExisting?: boolean }
    ) => {
        const preserveExisting = options?.preserveExisting ?? false;
        const requestId = ++attemptsRequestIdRef.current;
        if (!preserveExisting) {
            detailsRefreshIdRef.current += 1;
            setRefreshingDetails(false);
        }
        selectedDeliveryIdRef.current = deliveryId;
        setSelectedDeliveryId(deliveryId);
        if (!preserveExisting) {
            setDeliveryAttempts([]);
            setAttemptsLoading(true);
        }
        setAttemptsError('');

        try {
            const data = await fetchDeliveryAttempts(deliveryId);
            if (
                !mountedRef.current ||
                attemptsRequestIdRef.current !== requestId ||
                selectedDeliveryIdRef.current !== deliveryId ||
                activeWebhookIdRef.current === null
            ) {
                return;
            }
            setDeliveryAttempts(Array.isArray(data.attempts) ? data.attempts : []);
        } catch (err) {
            if (
                !mountedRef.current ||
                attemptsRequestIdRef.current !== requestId ||
                selectedDeliveryIdRef.current !== deliveryId ||
                activeWebhookIdRef.current === null
            ) {
                return;
            }
            if (isAuthRedirectError(err)) {
                return;
            }
            const message =
                err instanceof WebhooksApiError
                    ? err.message
                    : err instanceof Error && err.message
                        ? err.message
                        : 'Não foi possível carregar o histórico de tentativas.';
            setAttemptsError(message);
        } finally {
            if (
                mountedRef.current &&
                attemptsRequestIdRef.current === requestId &&
                selectedDeliveryIdRef.current === deliveryId &&
                activeWebhookIdRef.current !== null
            ) {
                setAttemptsLoading(false);
            }
        }
    }, []);

    const handleRefreshDeliveryDetails = async () => {
        const endpointId = selectedWebhook?.id ?? null;
        const deliveryId = selectedDeliveryIdRef.current;
        if (!endpointId || !deliveryId || refreshingDetails || attemptsLoading) {
            return;
        }

        const refreshId = ++detailsRefreshIdRef.current;
        const deliveriesRequestId = ++deliveriesRequestIdRef.current;
        pollAttemptsRef.current = 0;
        setDeliveriesRefreshError('');
        setRefreshingDetails(true);

        const refreshDeliveriesPromise = fetchDeliveries(endpointId)
            .then((data) => {
                if (
                    mountedRef.current &&
                    activeWebhookIdRef.current === endpointId &&
                    deliveriesRequestIdRef.current === deliveriesRequestId &&
                    detailsRefreshIdRef.current === refreshId
                ) {
                    applyDeliveriesUpdate(endpointId, data.deliveries);
                }
            })
            .catch((err) => {
                if (isAuthRedirectError(err)) {
                    return;
                }
                if (
                    mountedRef.current &&
                    activeWebhookIdRef.current === endpointId &&
                    deliveriesRequestIdRef.current === deliveriesRequestId &&
                    detailsRefreshIdRef.current === refreshId
                ) {
                    const message =
                        err instanceof WebhooksApiError
                            ? err.message
                            : err instanceof Error && err.message
                                ? err.message
                                : 'Não foi possível atualizar a lista de entregas.';
                    setDeliveriesRefreshError(message);
                }
            });

        await Promise.all([
            refreshDeliveriesPromise,
            loadDeliveryAttempts(deliveryId, { preserveExisting: true }),
        ]);

        if (
            mountedRef.current &&
            activeWebhookIdRef.current === endpointId &&
            detailsRefreshIdRef.current === refreshId
        ) {
            setRefreshingDetails(false);
        }
    };

    const handleToggleDeliveryDetails = (deliveryId: string) => {
        if (selectedDeliveryIdRef.current === deliveryId) {
            resetDeliveryDetails();
            return;
        }
        void loadDeliveryAttempts(deliveryId);
    };

    const closeDeliveriesModal = () => {
        activeWebhookIdRef.current = null;
        deliveriesRequestIdRef.current += 1;
        pollAttemptsRef.current = 0;
        resetDeliveryDetails();
        setDeliveriesRefreshError('');
        setShowDeliveriesModal(false);
        setResendFeedback(null);
        setResendingIds({});
    };

    const handleViewHistory = async (webhook: Webhook) => {
        activeWebhookIdRef.current = webhook.id;
        const deliveriesRequestId = ++deliveriesRequestIdRef.current;
        pollAttemptsRef.current = 0;
        resetDeliveryDetails();
        setSelectedWebhook(webhook);
        setDeliveries([]);
        setDeliveriesError('');
        setDeliveriesRefreshError('');
        setResendFeedback(null);
        setResendingIds({});
        setDeliveriesLoading(true);
        setShowDeliveriesModal(true);

        try {
            const data = await fetchDeliveries(webhook.id);
            if (
                mountedRef.current &&
                activeWebhookIdRef.current === webhook.id &&
                deliveriesRequestIdRef.current === deliveriesRequestId
            ) {
                applyDeliveriesUpdate(webhook.id, data.deliveries);
            }
        } catch (err) {
            if (
                mountedRef.current &&
                activeWebhookIdRef.current === webhook.id &&
                deliveriesRequestIdRef.current === deliveriesRequestId &&
                err instanceof Error &&
                !isAuthRedirectError(err)
            ) {
                setDeliveriesError(err.message);
            }
        } finally {
            if (
                mountedRef.current &&
                activeWebhookIdRef.current === webhook.id &&
                deliveriesRequestIdRef.current === deliveriesRequestId
            ) {
                setDeliveriesLoading(false);
            }
        }
    };

    const handleResend = async (delivery: Delivery) => {
        if (!RESENDABLE_STATUSES.has(delivery.status) || resendingIds[delivery.id]) {
            return;
        }

        const endpointId = selectedWebhook?.id ?? null;
        setResendFeedback(null);
        setResendingIds(prev => ({ ...prev, [delivery.id]: true }));

        try {
            const updated = await resendDelivery(delivery.id);
            if (!mountedRef.current || activeWebhookIdRef.current !== endpointId) return;

            deliveriesRequestIdRef.current += 1;
            pollAttemptsRef.current = 0;
            const nextDeliveries = deliveries.map(d =>
                d.id === updated.id
                    ? { ...d, status: updated.status, attempts: updated.attempts }
                    : d
            );
            setDeliveries(prev =>
                prev.map(d =>
                    d.id === updated.id
                        ? { ...d, status: updated.status, attempts: updated.attempts }
                        : d
                )
            );
            if (endpointId) {
                syncLastDeliveryStatus(endpointId, nextDeliveries);
            }
            setResendFeedback({
                message: 'Reenvio agendado com sucesso.',
                type: 'success',
                deliveryId: updated.id,
            });
        } catch (err) {
            if (!mountedRef.current || activeWebhookIdRef.current !== endpointId) return;
            if (isAuthRedirectError(err)) {
                return;
            }

            if (err instanceof WebhooksApiError && err.status === 409) {
                setResendFeedback({
                    message: 'Entrega já está em processamento ou na fila.',
                    type: 'info',
                });
                if (endpointId) {
                    const deliveriesRequestId = ++deliveriesRequestIdRef.current;
                    pollAttemptsRef.current = 0;
                    try {
                        const data = await fetchDeliveries(endpointId);
                        if (
                            mountedRef.current &&
                            activeWebhookIdRef.current === endpointId &&
                            deliveriesRequestIdRef.current === deliveriesRequestId
                        ) {
                            applyDeliveriesUpdate(endpointId, data.deliveries);
                        }
                    } catch {
                        // Atualização silenciosa; o alerta de 409 já foi exibido
                    }
                }
                return;
            }

            const message = err instanceof Error ? err.message : 'Erro desconhecido';
            setResendFeedback({ message: `Erro ao reenviar entrega: ${message}`, type: 'error' });
        } finally {
            if (mountedRef.current && activeWebhookIdRef.current === endpointId) {
                setResendingIds(prev => {
                    const next = { ...prev };
                    delete next[delivery.id];
                    return next;
                });
            }
        }
    };

    // Polling curto enquanto o modal estiver aberto e houver entrega ativa (pending/queued/in_flight)
    useEffect(() => {
        if (!showDeliveriesModal || !selectedWebhook || refreshingDetails) return;
        const hasActive = deliveries.some(d => ACTIVE_DELIVERY_STATUSES.has(d.status));
        if (!hasActive) {
            pollAttemptsRef.current = 0;
            return;
        }
        if (pollAttemptsRef.current >= MAX_DELIVERY_POLL_ATTEMPTS) return;

        let cancelled = false;
        const endpointId = selectedWebhook.id;
        const timer = setTimeout(async () => {
            if (cancelled || activeWebhookIdRef.current !== endpointId) return;
            const deliveriesRequestId = ++deliveriesRequestIdRef.current;
            pollAttemptsRef.current += 1;
            try {
                const data = await fetchDeliveries(endpointId);
                if (
                    !cancelled &&
                    mountedRef.current &&
                    activeWebhookIdRef.current === endpointId &&
                    deliveriesRequestIdRef.current === deliveriesRequestId
                ) {
                    const currentSelectedId = selectedDeliveryIdRef.current;
                    const prevSelected = currentSelectedId
                        ? deliveries.find(d => d.id === currentSelectedId)
                        : undefined;
                    const nextSelected = currentSelectedId
                        ? data.deliveries.find(d => d.id === currentSelectedId)
                        : undefined;

                    applyDeliveriesUpdate(endpointId, data.deliveries);

                    if (
                        nextSelected &&
                        prevSelected &&
                        (nextSelected.status !== prevSelected.status ||
                            nextSelected.attempts !== prevSelected.attempts)
                    ) {
                        void loadDeliveryAttempts(nextSelected.id, { preserveExisting: true });
                    }
                }
            } catch {
                // Falha silenciosa em background; 401 segue no interceptor global
            }
        }, DELIVERY_POLL_INTERVAL_MS);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [showDeliveriesModal, selectedWebhook, deliveries, refreshingDetails, applyDeliveriesUpdate, loadDeliveryAttempts]);

    const selectedDelivery = selectedDeliveryId
        ? deliveries.find(d => d.id === selectedDeliveryId) ?? null
        : null;

    const getAttemptStatusCodeBadge = (statusCode?: number) => {
        if (statusCode === undefined) {
            return (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400">
                    —
                </span>
            );
        }
        const colorClass =
            statusCode >= 200 && statusCode < 300
                ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                : statusCode >= 300 && statusCode < 400
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300'
                    : 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300';
        return (
            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium font-mono ${colorClass}`}>
                {statusCode}
            </span>
        );
    };

    const getDeliveryStatusBadge = (status: Delivery['status']) => {
        const colors: Record<Delivery['status'], string> = {
            succeeded: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
            pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
            queued: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
            in_flight: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
            dead: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
        };
        return (
            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${colors[status] || 'bg-slate-100 text-slate-800 dark:bg-slate-700 dark:text-slate-300'}`}>
                {status}
            </span>
        );
    };

    const getLastDeliveryStatusBadge = (status: Webhook['last_delivery_status']) => {
        if (!status) {
            return (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400">
                    Nenhuma entrega
                </span>
            );
        }
        const colors: Record<NonNullable<Webhook['last_delivery_status']>, string> = {
            succeeded: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
            pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
            queued: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
            in_flight: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
            dead: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
        };
        return (
            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${colors[status] || 'bg-slate-100 text-slate-800 dark:bg-slate-700 dark:text-slate-300'}`}>
                {status}
            </span>
        );
    };

    return (
        <>
                {/* Create Webhook Button */}
                <div className="mb-8">
                    <button
                        onClick={() => setShowModal(true)}
                        className="px-6 py-2 bg-indigo-600 text-white font-medium rounded-md hover:bg-indigo-700 transition-colors"
                    >
                        Novo Webhook
                    </button>
                </div>

                {/* Error Message */}
                {error && (
                    <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-md text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300" role="alert">
                        {error}
                    </div>
                )}

                {/* Toast Notification */}
                {toast && (
                    <div className={`mb-6 p-4 rounded-md ${toast.type === 'success' ? 'bg-green-50 border border-green-200 text-green-700 dark:bg-green-900/20 dark:border-green-800 dark:text-green-300' : toast.type === 'error' ? 'bg-red-50 border border-red-200 text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300' : 'bg-amber-50 border border-amber-200 text-amber-800 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-300'}`} role="alert">
                        {toast.message}
                    </div>
                )}

                {/* One-time Webhook Secret Banner */}
                {createdWebhookSecret && (
                    <div
                        className="bg-green-50 border-l-4 border-green-500 p-4 mb-6 rounded-md dark:bg-green-900/20 dark:border-green-800"
                        role="status"
                        aria-label="Segredo do webhook criado"
                    >
                        <div className="flex items-start justify-between gap-4">
                            <div className="flex-1 min-w-0">
                                <h3 className="text-sm font-medium text-green-800 dark:text-green-300">
                                    Webhook criado com sucesso!
                                </h3>
                                <div className="mt-2 text-sm text-green-700 dark:text-green-300">
                                    <p>
                                        Salve este segredo agora. Ele será exibido uma única vez e não poderá ser mostrado novamente.
                                    </p>
                                    <div className="flex items-center gap-2 mt-2">
                                        <code
                                            className="block flex-1 p-2 bg-green-100 rounded text-slate-800 font-mono break-all cursor-pointer dark:bg-green-900/30 dark:text-green-100"
                                            onClick={handleCopyWebhookSecret}
                                        >
                                            {createdWebhookSecret}
                                        </code>
                                        <button
                                            type="button"
                                            onClick={handleCopyWebhookSecret}
                                            className="px-3 py-1.5 text-xs font-medium rounded bg-green-200 text-green-800 hover:bg-green-300 dark:bg-green-800 dark:text-green-100 dark:hover:bg-green-700 transition-colors shrink-0"
                                            title="Copiar segredo"
                                        >
                                            {createdSecretCopied ? 'Copiado!' : 'Copiar'}
                                        </button>
                                    </div>
                                    <p className="mt-2 text-xs text-green-800 dark:text-green-200">
                                        Veja como validar a assinatura HMAC-SHA256 na{' '}
                                        <Link
                                            to="/docs#webhooks"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="underline font-semibold hover:text-green-900 dark:hover:text-white"
                                        >
                                            documentação de webhooks
                                        </Link>
                                        .
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={handleDismissWebhookSecret}
                                className="px-2.5 py-1 text-xs font-medium rounded border border-green-300 text-green-800 hover:bg-green-100 dark:border-green-700 dark:text-green-200 dark:hover:bg-green-900/40 transition-colors shrink-0"
                            >
                                Dispensar
                            </button>
                        </div>
                    </div>
                )}

                {/* Webhooks Table */}
                <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700" role="table">
                            <thead className="bg-slate-50 dark:bg-slate-900/50">
                                <tr>
                                    <th className="px-3 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">URL</th>
                                    <th className="px-3 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Eventos</th>
                                    <th className="px-3 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                                    <th className="px-3 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Criado em</th>
                                    <th className="px-3 py-3 text-right text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Ações</th>
                                </tr>
                            </thead>
                            <tbody className="bg-white dark:bg-slate-800 divide-y divide-slate-200 dark:divide-slate-700">
                                {loading ? (
                                    <tr>
                                        <td colSpan={5} className="px-3 py-8 text-center text-slate-500 dark:text-slate-400">
                                            Carregando webhooks...
                                        </td>
                                    </tr>
                                ) : webhooks.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="px-3 py-8 text-center text-slate-500 dark:text-slate-400">
                                            Nenhum webhook configurado. Clique em "Novo Webhook" para começar.
                                        </td>
                                    </tr>
                                ) : (
                                    webhooks.map((wh) => (
                                        <tr key={wh.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors">
                                            <td className="px-3 py-3 max-w-[180px]">
                                                <div className="text-xs text-slate-900 dark:text-white font-mono truncate" title={wh.url}>{wh.url}</div>
                                            </td>
                                            <td className="px-3 py-3 max-w-[220px]">
                                                <div className="text-xs text-slate-700 dark:text-slate-300 flex flex-wrap gap-1">
                                                    {(wh.subscriptions ?? []).map((event, idx) => (
                                                        <span key={idx} className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300">
                                                            {event}
                                                        </span>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-3 py-3 whitespace-nowrap">
                                                {getLastDeliveryStatusBadge(wh.last_delivery_status)}
                                            </td>
                                            <td className="px-3 py-3 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                                                {new Date(wh.created_at).toLocaleDateString('pt-BR', {
                                                    day: '2-digit',
                                                    month: '2-digit',
                                                    year: 'numeric',
                                                    hour: '2-digit',
                                                    minute: '2-digit'
                                                })}
                                            </td>
                                            <td className="px-3 py-3 whitespace-nowrap text-right">
                                                <div className="inline-flex items-center gap-2 text-xs font-medium">
                                                    <button
                                                        onClick={() => handleViewHistory(wh)}
                                                        className="text-indigo-600 hover:text-indigo-900 dark:text-indigo-400 dark:hover:text-indigo-300"
                                                    >
                                                        Ver Histórico
                                                    </button>
                                                    {wh.status !== 'inactive' && (
                                                        <button
                                                            onClick={() => handleTestEvent(wh.id)}
                                                            disabled={testLoading[wh.id]}
                                                            className="text-amber-600 hover:text-amber-900 dark:text-amber-400 dark:hover:text-amber-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                                        >
                                                            {testLoading[wh.id] ? 'Enviando...' : 'Enviar Teste'}
                                                        </button>
                                                    )}
                                                    <button
                                                        onClick={() => handleDelete(wh.id)}
                                                        className="text-red-600 hover:text-red-900 dark:text-red-400 dark:hover:text-red-300"
                                                    >
                                                        Excluir
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Create Webhook Modal */}
                {showModal && (
                    <div className="fixed inset-0 z-50 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="modal-title">
                        <div className="flex min-h-full items-center justify-center p-4">
                            <div className="fixed inset-0 bg-slate-500 bg-opacity-75 transition-opacity" onClick={() => { setShowModal(false); setModalError(""); setIsPlanLimitError(false); }} />
                            <div className="relative w-full max-w-md bg-white dark:bg-slate-800 rounded-xl shadow-xl transform transition-all border border-slate-200 dark:border-slate-700">
                                <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-700">
                                    <h2 id="modal-title" className="text-lg font-semibold text-slate-900 dark:text-white">Criar Novo Webhook</h2>
                                    {modalError && (
                                        <div className="mb-3 p-3 bg-red-50 border border-red-200 rounded-md text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300 text-sm">
                                            {modalError}
                                            {isPlanLimitError && (
                                                <div className="mt-2">
                                                    <Link
                                                        to="/billing"
                                                        className="underline font-semibold ml-1 text-blue-600 dark:text-blue-400 hover underline"
                                                    >
                                                        Fazer upgrade do plano →
                                                    </Link>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <form onSubmit={handleCreate} className="p-6 space-y-4">
                                    <div>
                                        <label htmlFor="url" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                                            URL do Endpoint <span className="text-red-500">*</span>
                                        </label>
                                        <input
                                            type="url"
                                            id="url"
                                            required
                                            value={newUrl}
                                            onChange={(e) => setNewUrl(e.target.value)}
                                            placeholder="https://api.exemplo.com/webhook"
                                            className="w-full px-4 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500 dark:bg-slate-700 dark:border-slate-600 dark:text-white dark:placeholder-slate-400"
                                        />
                                    </div>

                                    <fieldset>
                                        <legend className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                                            Eventos <span className="text-red-500">*</span>
                                        </legend>
                                        <div className="flex flex-wrap gap-2 mb-2">
                                            <button
                                                type="button"
                                                onClick={() => setNewEvents(WEBHOOK_EVENTS.map(e => e.value))}
                                                className="px-3 py-1 text-xs font-medium text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded transition-colors"
                                            >
                                                Selecionar todos
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setNewEvents([])}
                                                className="px-3 py-1 text-xs font-medium text-slate-600 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded transition-colors"
                                            >
                                                Limpar
                                            </button>
                                        </div>
                                        <div className="space-y-2" role="group" aria-label="Eventos do webhook">
                                            {WEBHOOK_EVENTS.map((event) => {
                                                const checkboxId = `webhook-event-${event.value}`;
                                                return (
                                                    <label
                                                        key={event.value}
                                                        htmlFor={checkboxId}
                                                        className="flex items-center gap-3 p-3 bg-slate-50 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-600 rounded-lg cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            id={checkboxId}
                                                            value={event.value}
                                                            checked={newEvents.includes(event.value)}
                                                            onChange={(e) => {
                                                                if (e.target.checked) {
                                                                    setNewEvents(prev => [...prev, event.value]);
                                                                } else {
                                                                    setNewEvents(prev => prev.filter(v => v !== event.value));
                                                                }
                                                            }}
                                                            className="w-4 h-4 text-indigo-600 border-slate-300 rounded focus:ring-indigo-500 focus:ring-2 dark:border-slate-600 dark:bg-slate-700"
                                                        />
                                                        <div className="flex-1 min-w-0">
                                                            <code className="font-mono text-sm text-slate-900 dark:text-white">{event.label}</code>
                                                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">{event.description}</p>
                                                        </div>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                        {newEvents.length === 0 && (
                                            <p className="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">
                                                Selecione pelo menos um evento
                                            </p>
                                        )}
                                    </fieldset>

                                    <div className="p-3 bg-slate-50 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-600 rounded-md text-xs text-slate-600 dark:text-slate-300">
                                        O segredo de assinatura <code className="font-mono">HMAC-SHA256</code> será gerado automaticamente e exibido uma única vez após a criação.
                                    </div>

                                    <div className="flex justify-end gap-3 pt-4">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setShowModal(false);
                                                setNewUrl('');
                                                setNewEvents(WEBHOOK_EVENTS.map(e => e.value));
                                                setModalError("");
                                                setIsPlanLimitError(false);
                                            }}
                                            className="px-4 py-2 border border-slate-300 text-slate-700 font-medium rounded-md hover:bg-slate-50 transition-colors dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                                        >
                                            Cancelar
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={isSubmitting}
                                            className="px-4 py-2 bg-indigo-600 text-white font-medium rounded-md hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                                        >
                                            {isSubmitting ? 'Criando...' : 'Criar Webhook'}
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    </div>
                )}

                {/* Delivery History Modal */}
                {showDeliveriesModal && selectedWebhook && (
                    <div className="fixed inset-0 z-50 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="deliveries-modal-title">
                        <div className="flex min-h-full items-center justify-center p-4">
                            <div className="fixed inset-0 bg-slate-500 bg-opacity-75 transition-opacity" onClick={closeDeliveriesModal} />
                            <div className="relative w-full max-w-5xl bg-white dark:bg-slate-800 rounded-xl shadow-xl transform transition-all max-h-[80vh] flex flex-col border border-slate-200 dark:border-slate-700">
                                <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-700 flex justify-between items-center">
                                    <h2 id="deliveries-modal-title" className="text-lg font-semibold text-slate-900 dark:text-white">
                                        Histórico de Entregas - {selectedWebhook.url}
                                    </h2>
                                    <button
                                        onClick={closeDeliveriesModal}
                                        className="text-slate-400 hover:text-slate-500 dark:text-slate-500 dark:hover:text-slate-400 text-2xl leading-none p-1"
                                        aria-label="Fechar modal"
                                    >
                                        ×
                                    </button>
                                </div>
                                <div className="p-6 overflow-y-auto flex-1">
                                    {resendFeedback && (
                                        <div
                                            role={resendFeedback.type === 'error' ? 'alert' : 'status'}
                                            className={`mb-4 p-3 rounded-md border text-sm ${
                                                resendFeedback.type === 'success'
                                                    ? 'bg-green-50 border-green-200 text-green-700 dark:bg-green-900/20 dark:border-green-800 dark:text-green-300'
                                                    : resendFeedback.type === 'info'
                                                        ? 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-300'
                                                        : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300'
                                            }`}
                                        >
                                            {resendFeedback.message}
                                        </div>
                                    )}
                                    {deliveriesLoading ? (
                                        <div className="text-center py-12 text-slate-500 dark:text-slate-400">
                                            Carregando histórico de entregas...
                                        </div>
                                    ) : deliveriesError ? (
                                        <div className="p-4 bg-red-50 border border-red-200 rounded-md text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300" role="alert">
                                            Erro ao carregar entregas: {deliveriesError}
                                        </div>
                                    ) : deliveries.length === 0 ? (
                                        <div className="text-center py-12 text-slate-500 dark:text-slate-400 text-base">
                                            Nenhuma entrega encontrada para este webhook.
                                        </div>
                                    ) : (
                                        <div className="overflow-x-auto">
                                            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700" role="table">
                                                <thead className="bg-slate-50 dark:bg-slate-900/50 sticky top-0">
                                                    <tr>
                                                        <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Status</th>
                                                        <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Evento</th>
                                                        <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Tentativas</th>
                                                        <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Data/Hora</th>
                                                        <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Próxima Tentativa</th>
                                                        <th className="px-4 py-3 text-right text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Ações</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="bg-white dark:bg-slate-800 divide-y divide-slate-200 dark:divide-slate-700">
                                                    {deliveries.map((delivery) => {
                                                        const isSelected = selectedDeliveryId === delivery.id;
                                                        const isResending = Boolean(resendingIds[delivery.id]);
                                                        const canResend = RESENDABLE_STATUSES.has(delivery.status);
                                                        return (
                                                            <tr
                                                                key={delivery.id}
                                                                className={
                                                                    isSelected
                                                                        ? 'bg-indigo-50/60 dark:bg-indigo-900/20 transition-colors'
                                                                        : 'hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors'
                                                                }
                                                            >
                                                                <td className="px-4 py-4 whitespace-nowrap">
                                                                    {getDeliveryStatusBadge(delivery.status)}
                                                                </td>
                                                                <td className="px-4 py-4">
                                                                    <div className="text-sm text-slate-900 dark:text-white font-mono">{delivery.event_type}</div>
                                                                    <div
                                                                        className="text-xs text-slate-500 dark:text-slate-400 font-mono break-all max-w-xs mt-1"
                                                                        title="Event ID"
                                                                    >
                                                                        {delivery.event_id}
                                                                    </div>
                                                                </td>
                                                                <td className="px-4 py-4 whitespace-nowrap text-sm text-slate-700 dark:text-slate-300">
                                                                    {delivery.attempts}
                                                                </td>
                                                                <td className="px-4 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-400">
                                                                    {formatDateTimeWithSeconds(delivery.created_at)}
                                                                </td>
                                                                <td className="px-4 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-400">
                                                                    {delivery.next_attempt_at ? (
                                                                        formatDateTimeWithSeconds(delivery.next_attempt_at)
                                                                    ) : (
                                                                        <span className="text-slate-400 dark:text-slate-500">—</span>
                                                                    )}
                                                                </td>
                                                                <td className="px-4 py-4 whitespace-nowrap text-right text-sm font-medium">
                                                                    <div className="inline-flex items-center justify-end gap-3">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleToggleDeliveryDetails(delivery.id)}
                                                                            aria-expanded={isSelected}
                                                                            className="text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition-colors"
                                                                        >
                                                                            {isSelected ? 'Ocultar' : 'Detalhes'}
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleResend(delivery)}
                                                                            disabled={!canResend || isResending}
                                                                            title={
                                                                                canResend
                                                                                    ? 'Reenviar esta entrega'
                                                                                    : 'Entrega já está na fila ou em processamento'
                                                                            }
                                                                            className="text-indigo-600 hover:text-indigo-900 dark:text-indigo-400 dark:hover:text-indigo-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                                                        >
                                                                            {isResending ? 'Reenviando...' : 'Reenviar'}
                                                                        </button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                            {selectedDelivery && (
                                                <section
                                                    aria-labelledby="delivery-details-heading"
                                                    className="mt-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 p-4"
                                                >
                                                    <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
                                                        <div className="min-w-0">
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <h3
                                                                    id="delivery-details-heading"
                                                                    className="text-sm font-semibold text-slate-900 dark:text-white"
                                                                >
                                                                    Detalhes da entrega
                                                                </h3>
                                                                {getDeliveryStatusBadge(selectedDelivery.status)}
                                                            </div>
                                                            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                                                                <span className="font-mono break-all">Delivery ID: {selectedDelivery.id}</span>
                                                                <span className="font-mono break-all">Event ID: {selectedDelivery.event_id}</span>
                                                                <span className="font-mono break-all">Evento: {selectedDelivery.event_type}</span>
                                                            </div>
                                                        </div>
                                                        <div className="inline-flex items-center gap-3">
                                                            <button
                                                                type="button"
                                                                onClick={() => void handleRefreshDeliveryDetails()}
                                                                disabled={attemptsLoading || refreshingDetails}
                                                                className="text-xs font-medium text-indigo-600 hover:text-indigo-900 dark:text-indigo-400 dark:hover:text-indigo-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                                            >
                                                                {refreshingDetails ? 'Atualizando...' : 'Atualizar'}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={resetDeliveryDetails}
                                                                className="text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                                                            >
                                                                Fechar detalhes
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {deliveriesRefreshError && (
                                                        <div
                                                            className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-md text-amber-800 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-300 text-xs"
                                                            role="alert"
                                                        >
                                                            Não foi possível atualizar o status da entrega: {deliveriesRefreshError}
                                                        </div>
                                                    )}

                                                    <div className="mt-4">
                                                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">
                                                            Histórico de tentativas
                                                        </h4>

                                                        {attemptsLoading ? (
                                                            <div className="py-6 text-center text-sm text-slate-500 dark:text-slate-400" role="status">
                                                                Carregando histórico de tentativas...
                                                            </div>
                                                        ) : attemptsError ? (
                                                            <div
                                                                className="p-3 bg-red-50 border border-red-200 rounded-md text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300 text-sm flex flex-wrap items-center justify-between gap-3"
                                                                role="alert"
                                                            >
                                                                <span className="break-words">
                                                                    Erro ao carregar tentativas: {attemptsError}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => void loadDeliveryAttempts(selectedDelivery.id)}
                                                                    className="px-3 py-1 text-xs font-medium rounded border border-red-300 text-red-700 hover:bg-red-100 dark:border-red-700 dark:text-red-200 dark:hover:bg-red-900/40 transition-colors"
                                                                >
                                                                    Tentar novamente
                                                                </button>
                                                            </div>
                                                        ) : deliveryAttempts.length === 0 ? (
                                                            <div className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                                                                Ainda não há tentativas registradas para esta entrega.
                                                            </div>
                                                        ) : (
                                                            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                                                                <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700">
                                                                    <thead className="bg-slate-50 dark:bg-slate-900/50">
                                                                        <tr>
                                                                            <th className="px-3 py-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Tentativa</th>
                                                                            <th className="px-3 py-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Status HTTP</th>
                                                                            <th className="px-3 py-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Duração</th>
                                                                            <th className="px-3 py-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Início</th>
                                                                            <th className="px-3 py-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Fim</th>
                                                                            <th className="px-3 py-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Erro</th>
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                                                                        {deliveryAttempts.map((attempt) => (
                                                                            <tr key={attempt.id} className="align-top">
                                                                                <td className="px-3 py-2.5 whitespace-nowrap text-xs font-medium text-slate-900 dark:text-white">
                                                                                    #{attempt.attempt_number}
                                                                                </td>
                                                                                <td className="px-3 py-2.5 whitespace-nowrap text-xs">
                                                                                    {getAttemptStatusCodeBadge(attempt.status_code)}
                                                                                </td>
                                                                                <td className="px-3 py-2.5 whitespace-nowrap text-xs text-slate-700 dark:text-slate-300 font-mono">
                                                                                    {formatDurationMs(attempt.duration_ms)}
                                                                                </td>
                                                                                <td className="px-3 py-2.5 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                                                                                    {formatDateTimeWithSeconds(attempt.started_at)}
                                                                                </td>
                                                                                <td className="px-3 py-2.5 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                                                                                    {formatDateTimeWithSeconds(attempt.finished_at)}
                                                                                </td>
                                                                                <td className="px-3 py-2.5 text-xs max-w-xs">
                                                                                    {attempt.error ? (
                                                                                        <p className="text-red-700 dark:text-red-300 font-mono whitespace-pre-wrap break-words">
                                                                                            {attempt.error}
                                                                                        </p>
                                                                                    ) : (
                                                                                        <span className="text-slate-400 dark:text-slate-500">—</span>
                                                                                    )}
                                                                                </td>
                                                                            </tr>
                                                                        ))}
                                                                    </tbody>
                                                                </table>
                                                            </div>
                                                        )}
                                                    </div>
                                                </section>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 rounded-b-xl">
                                    <button
                                        onClick={closeDeliveriesModal}
                                        className="px-4 py-2 border border-slate-300 text-slate-700 font-medium rounded-md hover:bg-slate-100 transition-colors dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                                    >
                                        Fechar
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* Delete Confirmation Modal */}
                <ConfirmModal
                    isOpen={showDeleteConfirmModal}
                    onClose={handleCancelDelete}
                    onConfirm={handleConfirmDelete}
                    title="Excluir Webhook"
                    description="Tem certeza que deseja excluir este webhook? Esta ação não pode ser desfeita."
                    confirmText="Excluir"
                    cancelText="Cancelar"
                    isLoading={deleting}
                    variant="danger"
                />
        </>
    );
}