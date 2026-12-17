import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api, { safeJson } from '../lib/api';

interface APIKey {
    id: string;
    name: string;
    key_prefix: string;
    created_at: string;
    revoked_at: string | null;
}

interface Toast {
    message: string;
    type: 'success' | 'error';
}

export default function ApiKeys() {
    const navigate = useNavigate();
    const [keys, setKeys] = useState<APIKey[]>([]);
    const [name, setName] = useState('');
    const [newRawKey, setNewRawKey] = useState('');
    const [loading, setLoading] = useState(true);
    const [toast, setToast] = useState<Toast | null>(null);
    const [showConfirmModal, setShowConfirmModal] = useState(false);
    const [keyIdToRevoke, setKeyIdToRevoke] = useState<string | null>(null);
    const [revoking, setRevoking] = useState(false);
    const [showRevoked, setShowRevoked] = useState(false);
    const [newKeyCopied, setNewKeyCopied] = useState(false);

    // Set navigate for global 401 redirect
    api.setNavigate(navigate);

    const fetchKeys = async () => {
        try {
            // Using explicit /api prefix since api.ts no longer prepends base URL
            const res = await api.get('/api/api-keys');
            const data = await safeJson<APIKey[]>(res);
            setKeys(Array.isArray(data) ? data : []);
        } catch {
            // 401 errors are handled globally by the API client
        } finally {
            setLoading(false);
        }
    };

    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { fetchKeys(); }, []);

    // Auto-dismiss toast after 5 seconds
    useEffect(() => {
        if (toast) {
            const timer = setTimeout(() => setToast(null), 5000);
            return () => clearTimeout(timer);
        }
    }, [toast]);

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();

        try {
            // Using explicit /api prefix since api.ts no longer prepends base URL
            const res = await api.post('/api/api-keys', { name });

            if (!res.ok) {
                const errorData = await safeJson(res);
                throw new Error(typeof errorData === 'object' && errorData && 'message' in errorData ? String(errorData.message) : 'Erro ao criar chave');
            }

            const data = await safeJson<{ raw_key: string }>(res);
            setNewRawKey(data.raw_key);
            setName('');
            fetchKeys();
            setToast({ message: 'Chave criada com sucesso.', type: 'success' });
        } catch (err) {
            if (err instanceof Error && err.message !== 'Unauthorized - redirected to login') {
                setToast({ message: err.message || 'Erro ao criar chave de API', type: 'error' });
            }
        }
    };

    const handleRevoke = (id: string) => {
        setKeyIdToRevoke(id);
        setShowConfirmModal(true);
    };

    const handleConfirmRevoke = async () => {
        if (!keyIdToRevoke) return;

        setRevoking(true);
        setShowConfirmModal(false);

        try {
            const res = await api.delete(`/api/api-keys/${keyIdToRevoke}`);
            if (!res.ok) {
                const errorData = await safeJson(res);
                throw new Error(typeof errorData === 'object' && errorData && 'message' in errorData ? String(errorData.message) : 'Erro ao revogar');
            }
            fetchKeys();
            setToast({ message: 'Chave revogada com sucesso.', type: 'success' });
        } catch (err) {
            if (err instanceof Error && err.message !== 'Unauthorized - redirected to login') {
                setToast({ message: err.message || 'Erro ao revogar chave', type: 'error' });
            }
        } finally {
            setRevoking(false);
            setKeyIdToRevoke(null);
        }
    };

    const handleCancelRevoke = () => {
        setShowConfirmModal(false);
        setKeyIdToRevoke(null);
    };

    const handleCopyKey = async () => {
        if (!newRawKey) return;
        try {
            await navigator.clipboard.writeText(newRawKey);
            setNewKeyCopied(true);
            setTimeout(() => setNewKeyCopied(false), 2000);
        } catch (err) {
            setToast({ message: 'Erro ao copiar chave', type: 'error' });
        }
    };

    // Render toast if present
    const toastElement = toast ? (
        <div className={`mb-6 p-4 rounded-md ${toast.type === 'success' ? 'bg-green-50 border border-green-200 text-green-700 dark:bg-green-900/20 dark:border-green-800 dark:text-green-300' : 'bg-red-50 border border-red-200 text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300'}`} role="alert">
            {toast.message}
        </div>
    ) : null;

    // Render confirmation modal if open
    const modalElement = showConfirmModal ? (
        <div className="fixed inset-0 z-50 overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4">
                <div className="fixed inset-0 bg-slate-500 bg-opacity-75 transition-opacity" aria-hidden="true"></div>
                <div className="relative w-full max-w-md bg-white dark:bg-slate-800 rounded-xl shadow-xl p-6 border border-slate-200 dark:border-slate-700">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-white mb-2">Confirmar revogação</h3>
                    <p className="text-slate-600 dark:text-slate-400 mb-6">
                        Tem certeza que deseja revogar esta chave? Aplicações usando esta chave pararão de funcionar imediatamente.
                    </p>
                    <div className="flex justify-end gap-3">
                        <button
                            onClick={handleCancelRevoke}
                            className="px-4 py-2 bg-slate-100 text-slate-700 font-medium rounded-md hover:bg-slate-200 transition-colors dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
                        >
                            Cancelar
                        </button>
                        <button
                            onClick={handleConfirmRevoke}
                            disabled={revoking}
                            className="px-4 py-2 bg-red-600 text-white font-medium rounded-md hover:bg-red-700 disabled:opacity-50 transition-colors"
                        >
                            {revoking ? 'Revogando...' : 'Revogar'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    ) : null;

    // Render new key success message if present
    const newKeyElement = newRawKey ? (
        <div className="bg-green-50 border-l-4 border-green-500 p-4 mb-8 rounded-md dark:bg-green-900/20 dark:border-green-800">
            <div className="flex">
                <div className="ml-3">
                    <h3 className="text-sm font-medium text-green-800 dark:text-green-300">API Key criada com sucesso!</h3>
                    <div className="mt-2 text-sm text-green-700 dark:text-green-300">
                        <p>Copie esta chave agora. Ela não será mostrada novamente.</p>
                        <div className="flex items-center gap-2">
                            <code
                                className="block flex-1 mt-2 p-2 bg-green-100 rounded text-slate-800 font-mono break-all dark:bg-green-900/30 dark:text-green-100"
                                onClick={handleCopyKey}
                            >
                                {newRawKey}
                            </code>
                            <button
                                onClick={handleCopyKey}
                                className="px-2 py-1 text-xs font-medium rounded bg-green-200 text-green-800 hover:bg-green-300 transition-colors disabled:opacity-50"
                                title="Copiar chave"
                            >
                                {newKeyCopied ? 'Copiado!' : 'Copiar'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    ) : null;

    // Render create key form
    const createKeyForm = (
        <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm p-6 mb-8 border border-slate-200 dark:border-slate-700">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-4">Gerar Nova API Key</h2>
            <form onSubmit={handleCreate} className="flex flex-col sm:flex-row gap-4">
                <input
                    type="text" placeholder="Nome da chave (ex: Produção, Staging)" value={name} onChange={(e) => setName(e.target.value)} required
                    className="flex-1 px-4 py-2 border border-slate-300 rounded-md focus:ring-indigo-500 focus:border-indigo-500 dark:bg-slate-700 dark:border-slate-600 dark:text-white dark:placeholder-slate-400"
                />
                <button type="submit" className="px-6 py-2 bg-indigo-600 text-white font-medium rounded-md hover:bg-indigo-700 transition-colors">
                    Gerar Chave
                </button>
            </form>
        </div>
    );

    // Filter keys based on showRevoked flag
    const displayedKeys = showRevoked
        ? keys
        : keys.filter(k => !k.revoked_at);

    // Render table row for a key
    const renderKeyRow = (k: APIKey) => {
        const isRevoked = k.revoked_at !== null && k.revoked_at !== '';
        const statusLabel = isRevoked ? 'Revogada' : 'Ativa';
        const statusBg = isRevoked ? 'bg-slate-100' : 'bg-green-50';
        const statusText = isRevoked ? 'text-slate-600' : 'text-green-600';
        const statusBorder = isRevoked ? 'border-slate-300' : 'border-green-200';

        return (
            <tr
                key={k.id}
                className={`transition-colors ${isRevoked ? 'opacity-60' : ''} ${isRevoked ? 'dark:bg-slate-800/50' : 'bg-white'} ${!isRevoked ? 'dark:bg-slate-700/50' : ''}`}
            >
                <td className="font-medium text-slate-900 dark:text-white">
                    {k.name}
                </td>
                <td>
                    <code className="bg-slate-100 px-1 rounded dark:bg-slate-700 dark:text-slate-200">
                        {k.key_prefix}
                    </code>
                </td>
                <td className="text-sm text-slate-500 dark:text-slate-400">
                    {new Date(k.created_at).toLocaleString()}
                </td>
                <td className={`text-sm align-middle ${statusBorder} px-2 py-1 rounded}`}>
                    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${statusBg} ${statusText}`}>`{statusLabel}</span>
                </td>
                <td className="align-middle space-x-1">
                    {!isRevoked && (
                        <button
                            onClick={() => handleRevoke(k.id)}
                            className="px-2 py-0.5 text-slate-400 dark:text-slate-500 text-xs font-medium rounded hover:text-slate-600 dark:hover:text-slate-400 transition-colors"
                            title="Revogar chave"
                        >
                            Revogar
                        </button>
                    )}
                </td>
            </tr>
        );
    };

    // Render keys table
    const keysTable = loading ? (
        <p className="text-slate-500 dark:text-slate-400">Carregando...</p>
    ) : (
        <table className="w-full text-sm text-slate-500 dark:text-slate-400">
            <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700">
                    <th className="text-left py-2 font-medium text-slate-900 dark:text-white w-24">Nome</th>
                    <th className="text-left py-2 font-medium text-slate-900 dark:text-white w-32">Prefixo</th>
                    <th className="text-left py-2 font-medium text-slate-900 dark:text-white">Criada em</th>
                    <th className="text-left py-2 font-medium text-slate-900 dark:text-white w-40">Status</th>
                    <th className="text-left py-2 font-medium text-slate-900 dark:text-wide w-24">Ação</th>
                </tr>
            </thead>
            <tbody>
                {displayedKeys.map((k) => renderKeyRow(k))}
                {displayedKeys.length === 0 && !loading && (
                    <tr>
                        <td colSpan={5} className="text-center py-8 text-slate-500 dark:text-slate-400">Nenhuma API Key encontrada.</td>
                    </tr>
                )}
            </tbody>
        </table>
    );

    return (
        <div>
            {toastElement}
            {modalElement}
            {newKeyElement}
            {createKeyForm}

            <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-semibold text-slate-900 dark:text-white">Suas Chaves</h2>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => setShowRevoked(!showRevoked)}
                        className="px-2 py-0.5 text-slate-500 dark:text-slate-400 text-xs font-medium rounded hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                    >
                        {showRevoked ? 'Ocultar revogadas' : `Mostrar revogadas (${keys.filter(k => k.revoked_at !== null && k.revoked_at !== '').length})`}
                    </button>
                </div>
            </div>

            {keysTable}
        </div>
    );
}