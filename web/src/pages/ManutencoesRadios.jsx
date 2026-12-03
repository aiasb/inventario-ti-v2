import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePageHeader } from '../context/HeaderContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useFetchAll, useFetch, useLookup } from '../hooks/useApi.js';
import { api } from '../api/client.js';
import { StatusBadge } from '../components/StatusBadge.jsx';
import { Modal } from '../components/Modal.jsx';
import { ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { Icon } from '../components/Icons.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { formatDate, formatDateTime } from '../utils/format.js';

const COLUMNS = ['Aberta', 'Em andamento', 'Concluida'];
const COLUMN_LABELS = { Aberta: 'Aberta', 'Em andamento': 'Em andamento', Concluida: 'Concluída' };
const MANTER_TECNICO = 'manter';

function emptyForm() {
  return { modo: 'radio', radioId: '', frotaId: '', titulo: '', tipo: 'Corretiva', tecnicoId: '', descricao: '', data: '' };
}

function TecnicoSelect({ value, onChange, tecnicoAtual, required = false }) {
  const id = useId();
  const { data, loading, error } = useFetch('/manutencoes-radios/tecnicos');
  const tecnicos = data?.data ?? [];

  return (
    <div className="field">
      <label htmlFor={id}>{required ? 'Técnico responsável *' : 'Técnico'}</label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)} disabled={loading || !!error} required={required}>
        <option value="">{loading ? 'Carregando técnicos…' : required ? 'Selecione o técnico' : 'Sem técnico designado'}</option>
        {tecnicoAtual?.trim() && <option value={MANTER_TECNICO}>Manter {tecnicoAtual}</option>}
        {tecnicos.map((tecnico) => <option key={tecnico.id} value={tecnico.id}>{tecnico.nome}</option>)}
      </select>
      {error && <small role="alert">Não foi possível carregar os técnicos.</small>}
      {!loading && !error && tecnicos.length === 0 && (
        <small className="text-muted">Nenhum técnico ativo. Cadastre um em Cadastros → Técnicos.</small>
      )}
    </div>
  );
}

function vinculoLabel(m) {
  if (m.radio) return m.radio.numeroSerie;
  if (m.frota) return `Frota ${m.frota.numero} · ${m.frota.nome}`;
  return '—';
}

export function ManutencoesRadios() {
  const { toast } = useToast();
  const { usuario } = useAuth();
  const podeEditar = !!usuario?.permissoes?.manutencoesRadios?.podeEditar;
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setView] = useState('kanban');
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [radioSearch, setRadioSearch] = useState('');
  const [radioSelecionado, setRadioSelecionado] = useState(null);
  const [confirmMove, setConfirmMove] = useState(null);
  const [moving, setMoving] = useState(false);
  const [detalheItem, setDetalheItem] = useState(null);

  const { data, loading, reload } = useFetchAll('/manutencoes-radios', { limit: 100, sort: '-data' });
  const manutencoes = data?.data || [];

  const { data: radioData } = useFetch('/radios', { q: radioSearch, limit: 20 }, [radioSearch]);
  const radiosOptions = radioData?.data ?? [];
  const incluirRadioSelecionado = radioSelecionado && !radiosOptions.some((r) => r.id === radioSelecionado.id);
  const frotas = useLookup('/frotas');
  const frotasOptions = editingItem?.frota && !frotas.some((f) => f.id === editingItem.frota.id)
    ? [...frotas, editingItem.frota] : frotas;
  const insumos = useLookup('/insumos');

  useEffect(() => {
    if (searchParams.get('nova') === '1') {
      setShowForm(true);
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  usePageHeader({
    breadcrumb: 'Geotecnologia / Manutenções (Rádios)',
    title: 'Manutenções (Rádios)',
    action: (
      <button className="btn btn-primary" onClick={openNew}>
        <Icon name="plus" size={15} /> Nova OS
      </button>
    ),
  });

  function openNew() {
    setEditingItem(null);
    setForm(emptyForm());
    setRadioSearch('');
    setRadioSelecionado(null);
    setShowForm(true);
  }

  function openEdit(item) {
    setDetalheItem(null);
    setEditingItem(item);
    setRadioSearch('');
    setRadioSelecionado(item.radio);
    setForm({
      modo: item.radio || !item.frota ? 'radio' : 'frota',
      radioId: item.radio?.id ?? '',
      frotaId: item.frota?.id ?? '',
      titulo: item.titulo,
      tipo: item.tipo,
      tecnicoId: item.tecnico?.trim() ? MANTER_TECNICO : '',
      descricao: item.descricao ?? '',
      data: item.data?.slice(0, 10) ?? '',
    });
    setShowForm(true);
  }

  function moveStatus(item, status) {
    setDetalheItem(null);
    setConfirmMove({
      item, status, insumoIds: (item.insumos ?? []).map(({ id }) => id),
      tecnicoId: item.tecnico?.trim() ? MANTER_TECNICO : '',
    });
  }

  function toggleInsumo(id) {
    setConfirmMove((c) => {
      const has = c.insumoIds.includes(id);
      return { ...c, insumoIds: has ? c.insumoIds.filter((x) => x !== id) : [...c.insumoIds, id] };
    });
  }

  const precisaInsumo = confirmMove?.status === 'Concluida';
  const insumosAtivos = insumos.filter((insumo) => insumo.ativo);
  const insumosParaConclusao = [
    ...insumosAtivos,
    ...(confirmMove?.item.insumos ?? []).filter((insumo) => !insumosAtivos.some(({ id }) => id === insumo.id)),
  ];
  const vaiIniciar = confirmMove?.status === 'Em andamento';
  const moveDisabled = moving ||
    (precisaInsumo && !confirmMove.insumoIds.length) ||
    (vaiIniciar && !confirmMove.tecnicoId);

  async function handleConfirmMove() {
    if (!confirmMove || moveDisabled) return;
    const { item, status, insumoIds, tecnicoId } = confirmMove;
    setMoving(true);
    try {
      await api.patch(`/manutencoes-radios/${item.id}/status`, {
        status, insumoIds: precisaInsumo ? insumoIds : undefined,
        tecnicoId: vaiIniciar && tecnicoId !== MANTER_TECNICO ? Number(tecnicoId) : undefined,
      });
      setConfirmMove(null);
      toast(`OS movida para "${COLUMN_LABELS[status]}".`);
      reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setMoving(false);
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const vinculo = form.modo === 'radio' ? form.radioId : form.frotaId;
      const original = editingItem?.radio || editingItem?.frota;
      const mudouVinculo = !editingItem ||
        form.modo !== (editingItem.radio ? 'radio' : 'frota') ||
        String(vinculo) !== String(original?.id);
      const payload = {
        titulo: form.titulo,
        tipo: form.tipo,
        tecnicoId: form.tecnicoId === MANTER_TECNICO ? undefined : form.tecnicoId ? Number(form.tecnicoId) : null,
        descricao: form.descricao,
        data: form.data || undefined,
        ...(mudouVinculo && {
          radioId: form.modo === 'radio' ? form.radioId : null,
          frotaId: form.modo === 'frota' ? form.frotaId : null,
        }),
      };
      if (editingItem) {
        await api.put(`/manutencoes-radios/${editingItem.id}`, payload);
        toast('Ordem de serviço atualizada.');
      } else {
        await api.post('/manutencoes-radios', payload);
        toast('Ordem de serviço criada.');
      }
      setShowForm(false);
      reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  const grouped = COLUMNS.reduce((acc, col) => {
    acc[col] = manutencoes.filter((m) => m.status === col);
    return acc;
  }, {});

  return (
    <div>
      <div className="flex justify-between items-center mb-16">
        <div className="tabs" style={{ marginBottom: 0, border: 'none' }}>
          <div className={`tab ${view === 'kanban' ? 'active' : ''}`} onClick={() => setView('kanban')}>Kanban</div>
          <div className={`tab ${view === 'lista' ? 'active' : ''}`} onClick={() => setView('lista')}>Lista</div>
        </div>
      </div>

      {loading && <div className="center-py"><div className="spinner" /></div>}

      {!loading && manutencoes.length === 0 && (
        <div className="empty-state">
          <p>Nenhuma ordem de serviço registrada ainda.</p>
        </div>
      )}

      {!loading && manutencoes.length > 0 && view === 'kanban' && (
        <div className="kanban-board">
          {COLUMNS.map((col) => (
            <div className="kanban-col" key={col}>
              <div className="kanban-col-header">
                <span>{COLUMN_LABELS[col]}</span>
                <span>{grouped[col].length}</span>
              </div>
              <div className="kanban-col-body">
                {grouped[col].map((m) => (
                  <div className="kanban-card" key={m.id} onClick={() => setDetalheItem(m)} style={{ cursor: 'pointer' }}>
                    <div className="os-num">{m.os}</div>
                    <div className="titulo">{m.titulo}</div>
                    <div className="meta">
                      <span>{vinculoLabel(m)}</span>
                      <span>{formatDate(m.data)}</span>
                    </div>
                    {podeEditar && <div className="move-actions" onClick={(e) => e.stopPropagation()}>
                      <button className="btn btn-sm" onClick={() => openEdit(m)}>Editar OS</button>
                      {COLUMNS.filter((c) => c !== col).map((c) => (
                        <button key={c} className="btn btn-sm" onClick={() => moveStatus(m, c)}>
                          → {COLUMN_LABELS[c]}
                        </button>
                      ))}
                    </div>}
                  </div>
                ))}
                {grouped[col].length === 0 && <div className="text-muted" style={{ fontSize: 12, padding: '8px 4px' }}>Sem ordens nesta coluna.</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && manutencoes.length > 0 && view === 'lista' && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>OS</th><th>Rádio / Frota</th><th>Título</th><th>Tipo</th><th>Técnico</th><th>Data</th><th>Status</th>
                {podeEditar && <th>Ações</th>}
              </tr>
            </thead>
            <tbody>
              {manutencoes.map((m) => (
                <tr key={m.id} onClick={() => setDetalheItem(m)} style={{ cursor: 'pointer' }}>
                  <td className="mono" style={{ color: 'var(--accent)' }}>{m.os}</td>
                  <td className="mono">{vinculoLabel(m)}</td>
                  <td>{m.titulo}</td>
                  <td>{m.tipo}</td>
                  <td>{m.tecnico || '—'}</td>
                  <td>{formatDate(m.data)}</td>
                  <td><StatusBadge status={m.status} /></td>
                  {podeEditar && <td>
                    <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); openEdit(m); }}>Editar OS</button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showForm && (
        <Modal title={editingItem ? `Editar OS ${editingItem.os}` : 'Nova ordem de serviço'} onClose={() => setShowForm(false)}>
          <form onSubmit={handleSave}>
            <div className="form-grid">
              <div className="field full">
                <label>Vincular OS a *</label>
                <div className="tabs" style={{ marginBottom: 0, border: 'none' }}>
                  <div className={`tab ${form.modo === 'radio' ? 'active' : ''}`} onClick={() => setForm((f) => ({ ...f, modo: 'radio' }))}>Rádio</div>
                  <div className={`tab ${form.modo === 'frota' ? 'active' : ''}`} onClick={() => setForm((f) => ({ ...f, modo: 'frota' }))}>Frota</div>
                </div>
              </div>

              {form.modo === 'radio' && (
                <div className="field full">
                  <label>Rádio *</label>
                  <input className="input" placeholder="Buscar por nº de série ou modelo…" value={radioSearch} onChange={(e) => setRadioSearch(e.target.value)} />
                  <select className="input" required style={{ marginTop: 6 }} value={form.radioId} onChange={(e) => {
                    const radioId = e.target.value;
                    setRadioSelecionado(radiosOptions.find((radio) => String(radio.id) === radioId) ?? null);
                    setForm((f) => ({ ...f, radioId }));
                  }}>
                    <option value="">Selecione o rádio</option>
                    {incluirRadioSelecionado && (
                      <option value={radioSelecionado.id}>{radioSelecionado.modelo || 'Rádio'} · {radioSelecionado.numeroSerie}</option>
                    )}
                    {radiosOptions.map((r) => (
                      <option key={r.id} value={r.id}>{r.modelo || 'Rádio'} · {r.numeroSerie}</option>
                    ))}
                  </select>
                </div>
              )}

              {form.modo === 'frota' && (
                <div className="field full">
                  <label>Frota *</label>
                  <select className="input" required value={form.frotaId} onChange={(e) => setForm((f) => ({ ...f, frotaId: e.target.value }))}>
                    <option value="">Selecione a frota</option>
                    {frotasOptions.filter((f) => f.ativo || String(f.id) === String(form.frotaId)).map((f) => (
                      <option key={f.id} value={f.id}>{f.numero} · {f.nome}</option>
                    ))}
                  </select>
                  <p className="text-muted" style={{ fontSize: 12, marginTop: 4 }}>
                    Use quando o defeito ainda não foi isolado a um rádio específico.
                  </p>
                </div>
              )}

              <div className="field full">
                <label>Informar defeito *</label>
                <textarea className="input" rows={2} required value={form.titulo} onChange={(e) => setForm((f) => ({ ...f, titulo: e.target.value }))} />
              </div>
              <div className="field">
                <label>Tipo *</label>
                <select className="input" value={form.tipo} onChange={(e) => setForm((f) => ({ ...f, tipo: e.target.value }))}>
                  <option value="Corretiva">Corretiva</option>
                  <option value="Preventiva">Preventiva</option>
                </select>
              </div>
              <TecnicoSelect
                required={editingItem?.status === 'Em andamento'}
                tecnicoAtual={editingItem?.tecnico}
                value={form.tecnicoId}
                onChange={(tecnicoId) => setForm((f) => ({ ...f, tecnicoId }))}
              />
              <div className="field">
                <label>Data</label>
                <input type="date" className="input" value={form.data} onChange={(e) => setForm((f) => ({ ...f, data: e.target.value }))} />
              </div>
              <div className="field full">
                <label>Descrição</label>
                <textarea className="input" rows={3} value={form.descricao} onChange={(e) => setForm((f) => ({ ...f, descricao: e.target.value }))} />
              </div>
            </div>
            <div className="modal-footer" style={{ padding: '18px 0 0', border: 'none' }}>
              <button type="button" className="btn" onClick={() => setShowForm(false)}>Cancelar</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Salvando…' : editingItem ? 'Salvar alterações' : 'Abrir OS'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {detalheItem && (
        <Modal title={`OS ${detalheItem.os}`} onClose={() => setDetalheItem(null)}
          footer={podeEditar && <>
            <button className="btn" onClick={() => openEdit(detalheItem)}>Editar OS</button>
            {detalheItem.status === 'Aberta' && (
              <button className="btn btn-primary" onClick={() => moveStatus(detalheItem, 'Em andamento')}>Mover para Em andamento</button>
            )}
            {detalheItem.status !== 'Concluida' && (
              <button className="btn" onClick={() => moveStatus(detalheItem, 'Concluida')}>Concluir OS</button>
            )}
          </>}
        >
          <div className="form-grid">
            <div className="field">
              <label>Status</label>
              <div><StatusBadge status={detalheItem.status} /></div>
            </div>
            <div className="field">
              <label>Tipo</label>
              <div>{detalheItem.tipo}</div>
            </div>
            <div className="field full">
              <label>{detalheItem.radio ? 'Rádio' : 'Frota'}</label>
              <div>{vinculoLabel(detalheItem)}</div>
            </div>
            <div className="field full">
              <label>Defeito informado</label>
              <div>{detalheItem.titulo}</div>
            </div>
            {detalheItem.descricao && (
              <div className="field full">
                <label>Descrição</label>
                <div>{detalheItem.descricao}</div>
              </div>
            )}
            <div className="field">
              <label>Técnico</label>
              <div>{detalheItem.tecnico || '—'}</div>
            </div>
            <div className="field">
              <label>Data</label>
              <div>{formatDate(detalheItem.data)}</div>
            </div>
            <div className="field full">
              <label>Insumos utilizados</label>
              <div>{detalheItem.insumos?.length ? detalheItem.insumos.map((i) => i.nome).join(', ') : '—'}</div>
            </div>
            <div className="field">
              <label>Criada em</label>
              <div className="text-muted" style={{ fontSize: 12.5 }}>{formatDateTime(detalheItem.createdAt)}</div>
            </div>
            <div className="field">
              <label>Atualizada em</label>
              <div className="text-muted" style={{ fontSize: 12.5 }}>{formatDateTime(detalheItem.updatedAt)}</div>
            </div>
          </div>
        </Modal>
      )}

      {confirmMove && (
        <ConfirmDialog
          title="Mover ordem de serviço"
          message={`Mover ${confirmMove.item.os} para "${COLUMN_LABELS[confirmMove.status]}"?`}
          confirmLabel={moving ? 'Movendo…' : 'Mover'}
          confirmDisabled={moveDisabled}
          onConfirm={handleConfirmMove}
          onCancel={() => { if (!moving) setConfirmMove(null); }}
        >
          {vaiIniciar && (
            <div style={{ marginTop: 12 }}>
              <TecnicoSelect
                required
                tecnicoAtual={confirmMove.item.tecnico}
                value={confirmMove.tecnicoId}
                onChange={(tecnicoId) => setConfirmMove((current) => ({ ...current, tecnicoId }))}
              />
            </div>
          )}
          {precisaInsumo && (
            <div className="field full" style={{ marginTop: 12 }}>
              <label>Insumos utilizados * (selecione um ou mais)</label>
              {insumosParaConclusao.length === 0 && (
                <p className="text-muted">Cadastre um insumo ativo em Cadastros → Insumos.</p>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                {insumosParaConclusao.map((i) => (
                  <label key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 400, textTransform: 'none' }}>
                    <input
                      type="checkbox"
                      checked={confirmMove.insumoIds.includes(i.id)}
                      onChange={() => toggleInsumo(i.id)}
                    />
                    {i.nome}
                  </label>
                ))}
              </div>
            </div>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
