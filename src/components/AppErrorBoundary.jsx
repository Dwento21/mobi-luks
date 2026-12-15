import { Component } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    console.error('[app] Unhandled UI error:', error);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    window.location.href = '/';
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center px-4">
        <div className="max-w-xl w-full bg-white border border-zinc-200 rounded-3xl shadow-sm p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-red-50 text-red-500 mx-auto mb-5 flex items-center justify-center">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <h1 className="text-3xl font-bold text-zinc-900 mb-3">Щось пішло не так</h1>
          <p className="text-zinc-600 mb-8">
            Сторінка зіткнулася з неочікуваною помилкою. Дані не втрачені, спробуйте оновити сторінку або повернутися на головну.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Button onClick={this.handleReload} className="bg-orange-500 hover:bg-orange-600 text-white">
              Оновити сторінку
            </Button>
            <Button onClick={this.handleGoHome} variant="outline">
              На головну
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
