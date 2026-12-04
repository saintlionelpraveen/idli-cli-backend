import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';

class ConsoleErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen bg-[#FAF9FC] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white rounded-2xl border border-[#ECECEF] shadow-lg p-6 space-y-3 text-center">
            <div className="text-[16px] font-semibold text-slate-900">
              Console hit a rendering error
            </div>
            <p className="text-[12.5px] text-slate-600 break-words">
              {this.state.error?.message || 'An unexpected UI error occurred.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="idli-btn-primary px-4 py-2 rounded-xl text-[13px]"
            >
              Reload Console
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ConsoleErrorBoundary>
      <App />
    </ConsoleErrorBoundary>
  </React.StrictMode>
);
