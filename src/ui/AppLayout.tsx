import React, { useEffect, useState } from 'react';
import { Outlet, NavLink, useLocation } from 'react-router-dom';
import {
  Home, CheckSquare, GraduationCap,
  CalendarSearch, CalendarRange, BarChart3, QrCode, ClipboardList, CalendarDays,
  Sparkles, MoreHorizontal, X, BookOpen, ClipboardCheck, NotebookPen, Crown, UserCheck, HeartHandshake, Radio, MessageSquareText, Trophy
} from 'lucide-react';
import { aoMudarFila, listarFila, sincronizarFila } from '../data/filaChamada';
import { sincronizarSumulas } from '../data/filaSumula';
import { sincronizarSumulas as sincronizarSumulasRodizio } from '../data/filaSumulaRodizio';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Escudo "EF" (logo nova, nas cores do I.O.P.), servido pelo próprio app.
const LOGO_URL = "/logo-escudo-ef.svg";

type ItemMais = { to: string; icon: React.ReactNode; label: string };
const GRUPOS_MAIS: { titulo: string; itens: ItemMais[] }[] = [
  {
    titulo: 'Registrar',
    itens: [
      { to: '/relatos', icon: <MessageSquareText className="w-5 h-5" />, label: 'Relatos Rápidos' },
    ],
  },
  {
    titulo: 'Planejamento',
    itens: [
      { to: '/calendario', icon: <CalendarRange className="w-5 h-5" />, label: 'Calendário Escolar' },
      { to: '/diario-aulas', icon: <BookOpen className="w-5 h-5" />, label: 'Diário de Aulas' },
      { to: '/ia', icon: <Sparkles className="w-5 h-5" />, label: 'IA — Seq. Didática' },
      { to: '/history', icon: <CalendarSearch className="w-5 h-5" />, label: 'Histórico de Chamadas' },
    ],
  },
  {
    titulo: 'Avaliar',
    itens: [
      { to: '/avaliacoes', icon: <ClipboardList className="w-5 h-5" />, label: 'Avaliação' },
      { to: '/exercicios', icon: <NotebookPen className="w-5 h-5" />, label: 'Exercícios de Fixação' },
      { to: '/trabalhos', icon: <ClipboardCheck className="w-5 h-5" />, label: 'Trabalhos' },
      { to: '/prova-alunos', icon: <UserCheck className="w-5 h-5" />, label: 'Alunos para a Prova' },
      { to: '/acompanhamento-provas', icon: <Radio className="w-5 h-5" />, label: 'Painel ao Vivo - Provas' },
    ],
  },
  {
    titulo: 'Alunos',
    itens: [
      { to: '/alunos', icon: <QrCode className="w-5 h-5" />, label: 'Alunos / QR' },
      { to: '/alunos-especiais', icon: <HeartHandshake className="w-5 h-5" />, label: 'Alunos Especiais (AEE)' },
    ],
  },
  {
    titulo: 'Quadra',
    itens: [
      { to: '/rodizio', icon: <Crown className="w-5 h-5" />, label: 'Rodízio de Futsal' },
      { to: '/torneio', icon: <Trophy className="w-5 h-5" />, label: 'Torneios / Interclasses' },
    ],
  },
];

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const MAIS_PATHS = ['/calendario', '/history', '/ia', '/avaliacoes', '/alunos', '/diario-aulas', '/torneio', '/trabalhos', '/rodizio', '/prova-alunos', '/acompanhamento-provas', '/alunos-especiais', '/exercicios', '/relatos'];

function useOnline() {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

function useFilaPendente(online: boolean) {
  const [pendentes, setPendentes] = useState(0);
  useEffect(() => {
    const atualizar = () => { listarFila().then(l => setPendentes(l.length)); };
    atualizar();
    return aoMudarFila(atualizar);
  }, []);
  useEffect(() => { if (online) { sincronizarFila(); sincronizarSumulas(); sincronizarSumulasRodizio(); } }, [online]);
  return pendentes;
}

export function AppLayout() {
  const online = useOnline();
  const pendentes = useFilaPendente(online);
  const [maisAberto, setMaisAberto] = useState(false);
  const location = useLocation();

  const maisAtivo = MAIS_PATHS.some(p => location.pathname.startsWith(p));
  // Início usa duas colunas em tela larga; as outras telas ficam na coluna estreita.
  // Cabeçalho e conteúdo compartilham a mesma largura para o logo não ficar isolado à esquerda.
  const inicio = location.pathname === '/';
  const colunaLarga = inicio ? 'max-w-5xl' : 'max-w-2xl';

  return (
    <div
      className="flex flex-col h-[100dvh] bg-background text-on-surface overflow-hidden font-sans"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {pendentes > 0 && (
        <div className="bg-blue-600 text-white text-xs font-bold text-center px-3 py-1.5">
          {pendentes} chamada(s) guardada(s) no celular{online ? ' — enviando...' : ' — serão enviadas quando a rede voltar.'}
        </div>
      )}
      {!online && (
        <div className="bg-amber-500 text-white text-xs font-bold text-center px-3 py-1.5">
          Sem rede — mostrando os últimos dados salvos. Alterações só funcionam com internet.
        </div>
      )}
      {/* Header */}
      <header className="flex-shrink-0 h-20 bg-surface z-50 sticky top-0 shadow-sm border-b border-outline-variant">
        <div className={cn("h-full mx-auto w-full flex items-center px-margin-mobile", colunaLarga)}>
          <NavLink to="/" aria-label="Ir para a página inicial" className="flex items-center gap-2.5 pl-5 pr-2 min-w-0">
            <img
              src={LOGO_URL}
              alt=""
              width={53}
              height={60}
              className="h-[60px] w-auto flex-shrink-0"
            />
            <span className="font-bold text-xl text-primary truncate">Di&#225;rio de Classe EF</span>
          </NavLink>
          {/* Sempre visível, em qualquer aba */}
          <NavLink
            to="/"
            end
            className="ml-auto shrink-0 flex items-center gap-1.5 h-11 px-3.5 rounded-full text-sm font-bold bg-[#10289E] text-white shadow-sm active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#10289E]"
          >
            <Home className="w-4 h-4" aria-hidden />
            <span>Página inicial</span>
          </NavLink>
        </div>
      </header>

      {/* Main */}
      <main className={cn("flex-1 overflow-y-auto w-full pb-24", inicio && "bg-[#F1F5F9]")}>
        <div className={cn("mx-auto w-full px-margin-mobile", colunaLarga, location.pathname.startsWith('/report') ? "min-h-full" : "h-full")}>
          <Outlet />
        </div>
      </main>

      {/* Overlay do popup */}
      {maisAberto && (
        <div
          className="fixed inset-0 z-40 bg-black/30"
          onClick={() => setMaisAberto(false)}
        />
      )}

      {/* Popup Mais — itens agrupados por tipo de tarefa */}
      {maisAberto && (
        <div className="fixed bottom-20 right-2 z-50 bg-surface rounded-2xl shadow-xl border border-outline-variant overflow-hidden w-60 max-h-[calc(100dvh-7rem)] flex flex-col">
          <div className="px-4 py-2.5 border-b border-outline-variant flex items-center justify-between shrink-0">
            <span className="text-xs font-bold text-on-surface-variant uppercase tracking-wide">Mais ferramentas</span>
            <button onClick={() => setMaisAberto(false)} className="text-on-surface-variant" aria-label="Fechar">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="overflow-y-auto pb-1">
            {GRUPOS_MAIS.map(grupo => (
              <div key={grupo.titulo}>
                <p className="px-4 pt-3 pb-1 text-[11px] font-extrabold uppercase tracking-[0.08em] text-on-surface-variant/80">{grupo.titulo}</p>
                {grupo.itens.map(item => (
                  <React.Fragment key={item.to}>
                    <PopupItem
                      to={item.to}
                      icon={item.icon}
                      label={item.label}
                      onClick={() => setMaisAberto(false)}
                    />
                  </React.Fragment>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bottom Nav */}
      <nav className="fixed bottom-0 left-0 right-0 h-16 bg-surface border-t border-outline-variant shadow-lg flex items-center justify-around px-2 z-50 rounded-t-xl">
        <NavItem to="/" icon={<Home />} label="In&#237;cio" />
        <NavItem to="/attendance" icon={<CheckSquare />} label="Chamada" />
        <NavItem to="/grades" icon={<GraduationCap />} label="Notas" />
        <NavItem to="/report" icon={<BarChart3 />} label="Relat&#243;rios" />
        <button
          onClick={() => setMaisAberto(prev => !prev)}
          className={cn(
            "flex flex-col items-center justify-center w-full h-full gap-0.5 text-[11px] transition-all duration-150",
            (maisAtivo || maisAberto) ? "text-[#10289E] font-extrabold" : "text-on-surface-variant font-semibold"
          )}
        >
          <span className={cn("w-14 h-[30px] rounded-full flex items-center justify-center", (maisAtivo || maisAberto) && "bg-secondary-container")}>
            <MoreHorizontal className="w-5 h-5" />
          </span>
          <span>Mais</span>
        </button>
      </nav>
    </div>
  );
}

function NavItem({ to, icon, label }: { to: string; icon: React.ReactNode; label: string }) {
  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) => cn(
        "flex flex-col items-center justify-center w-full h-full gap-0.5 text-[11px] transition-all duration-150",
        isActive ? "text-[#10289E] font-extrabold" : "text-on-surface-variant font-semibold"
      )}
    >
      {({ isActive }) => (
        <>
          <span className={cn("w-14 h-[30px] rounded-full flex items-center justify-center", isActive && "bg-secondary-container")}>
            {React.cloneElement(icon as React.ReactElement, { className: 'w-5 h-5' })}
          </span>
          <span>{label}</span>
        </>
      )}
    </NavLink>
  );
}

function PopupItem({ to, icon, label, onClick }: { to: string; icon: React.ReactNode; label: string; onClick: () => void }) {
  const location = useLocation();
  const isActive = location.pathname.startsWith(to);
  return (
    <NavLink
      to={to}
      onClick={onClick}
      className={cn(
        "flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors",
        isActive
          ? "bg-secondary-container text-on-secondary-container"
          : "text-on-surface hover:bg-surface-variant"
      )}
    >
      {icon}
      <span>{label}</span>
    </NavLink>
  );
}
          
