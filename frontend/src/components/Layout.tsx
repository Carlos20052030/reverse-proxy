import { Outlet, Link, useNavigate, useLocation, Navigate } from 'react-router-dom';

export function Layout() {
    const navigate = useNavigate();
    const location = useLocation();

    const handleLogout = () => {
        localStorage.removeItem('token');
        localStorage.removeItem('refresh_token');
        navigate('/login');
    };

    const isActive = (path: string) => location.pathname === path;

    return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
            <nav className="bg-white dark:bg-slate-800 shadow-sm border-b border-slate-200 dark:border-slate-700">
                <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex justify-between h-16 items-center gap-4">
                        <div className="flex items-center gap-4 overflow-x-auto min-w-0">
                            <Link
                                to="/dashboard"
                                className={[
                                    'text-sm font-medium whitespace-nowrap',
                                    isActive('/dashboard') ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400',
                                    'hover:text-slate-900 dark:hover:text-slate-100',
                                    'transition-colors',
                                    isActive('/dashboard') ? '' : 'border-b-2 border-transparent',
                                    isActive('/dashboard') ? 'border-b-2 border-indigo-600' : 'border-b-2 border-transparent',
                                ].join(' ')}
                            >
                                Dashboard
                            </Link>
                            <span className="text-slate-300 dark:text-slate-600 shrink-0">/</span>
                            <Link
                                to="/api-keys"
                                className={[
                                    'text-sm font-medium whitespace-nowrap',
                                    isActive('/api-keys') ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400',
                                    'hover:text-slate-900 dark:hover:text-slate-100',
                                    'transition-colors',
                                    isActive('/api-keys') ? 'border-b-2 border-indigo-600' : 'border-b-2 border-transparent',
                                ].join(' ')}
                            >
                                Gerenciar API Keys
                            </Link>
                            <Link
                                to="/webhooks"
                                className={[
                                    'text-sm font-medium whitespace-nowrap',
                                    isActive('/webhooks') ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400',
                                    'hover:text-slate-900 dark:hover:text-slate-100',
                                    'transition-colors',
                                    isActive('/webhooks') ? 'border-b-2 border-indigo-600' : 'border-b-2 border-transparent',
                                ].join(' ')}
                            >
                                Gerenciar Webhooks
                            </Link>
                            <Link
                                to="/webhook-sources"
                                className={[
                                    'text-sm font-medium whitespace-nowrap',
                                    isActive('/webhook-sources') ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400',
                                    'hover:text-slate-900 dark:hover:text-slate-100',
                                    'transition-colors',
                                    isActive('/webhook-sources') ? 'border-b-2 border-indigo-600' : 'border-b-2 border-transparent',
                                ].join(' ')}
                            >
                                Fontes
                            </Link>
                            <Link
                                to="/billing"
                                className={[
                                    'text-sm font-medium whitespace-nowrap',
                                    isActive('/billing') ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400',
                                    'hover:text-slate-900 dark:hover:text-slate-100',
                                    'transition-colors',
                                    isActive('/billing') ? 'border-b-2 border-indigo-600' : 'border-b-2 border-transparent',
                                ].join(' ')}
                            >
                                Faturamento
                            </Link>
                            <Link
                                to="/docs"
                                className={[
                                    'text-sm font-medium whitespace-nowrap',
                                    isActive('/docs') ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400',
                                    'hover:text-slate-900 dark:hover:text-slate-100',
                                    'transition-colors',
                                    isActive('/docs') ? 'border-b-2 border-indigo-600' : 'border-b-2 border-transparent',
                                ].join(' ')}
                            >
                                Documentação
                            </Link>
                        </div>
                        <button
                            onClick={handleLogout}
                            className="text-sm font-medium text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300 transition-colors whitespace-nowrap shrink-0"
                        >
                            Sair
                        </button>
                    </div>
                </div>
            </nav>

            <main className="max-w-5xl mx-auto py-8 px-4 sm:px-6 lg:px-8">
                <Outlet />
            </main>
        </div>
    );
}

export function AuthLayout() {
    const isAuthenticated = !!localStorage.getItem('token');

    if (!isAuthenticated) {
        return <Outlet />;
    }

    return <Layout />;
}

export function ProtectedRoute() {
  const token = localStorage.getItem('token');

  if (!token) {
    // Redirect to login before rendering anything
    return <Navigate to="/login" replace />;
  }

  // Token exists - render Layout (which has its own Outlet for child routes)
  return <Layout />;
}