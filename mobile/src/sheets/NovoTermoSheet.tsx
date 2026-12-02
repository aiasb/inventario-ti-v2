import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BottomSheet } from '../components/BottomSheet';
import { FormField } from '../components/FormField';
import { SelectField } from '../components/SelectField';
import { EquipamentoPickerField } from '../components/EquipamentoPickerField';
import { colors } from '../theme/colors';
import { fonts } from '../theme/typography';
import { radius, spacing, touchTarget } from '../theme/spacing';
import { useAppData } from '../context/AppDataContext';
import { useToast } from '../context/ToastContext';
import { Equipamento } from '../types/models';

const NENHUM = 'Nenhum';

export function NovoTermoSheet({
  visible,
  onClose,
  equipamento,
}: {
  visible: boolean;
  onClose: () => void;
  /** Quando omitido, o usuário escolhe o equipamento na própria sheet. */
  equipamento?: Equipamento | null;
}) {
  const { equipamentos, responsaveis, termoModelos, criarTermo } = useAppData();
  const { showToast } = useToast();
  const [selecionados, setSelecionados] = useState<Equipamento[]>(equipamento ? [equipamento] : []);
  const [colaborador, setColaborador] = useState('');
  const [cargo, setCargo] = useState('');
  const [responsavelNome, setResponsavelNome] = useState(NENHUM);
  const [modeloNome, setModeloNome] = useState(NENHUM);
  const [observacoes, setObservacoes] = useState('');
  const [saving, setSaving] = useState(false);

  const responsavelOptions = useMemo(() => [NENHUM, ...responsaveis.map((r) => r.nome)], [responsaveis]);
  const modeloOptions = useMemo(
    () => [NENHUM, ...termoModelos.filter((m) => m.ativo).map((m) => m.nome)],
    [termoModelos]
  );

  useEffect(() => {
    if (!visible) return;
    setSelecionados(equipamento ? [equipamento] : []);
    setColaborador(equipamento?.responsavel?.nome || '');
    setCargo('');
    setResponsavelNome(NENHUM);
    setModeloNome(NENHUM);
    setObservacoes('');
  }, [visible, equipamento]);

  function handleAddEquipamento(item: Equipamento | null) {
    if (!item) return;
    if (selecionados.some((x) => x.id === item.id)) return;
    setSelecionados((prev) => [...prev, item]);
  }

  function handleRemoveEquipamento(id: number) {
    setSelecionados((prev) => prev.filter((x) => x.id !== id));
  }

  async function handleSave() {
    if (!selecionados.length) {
      showToast('Selecione ao menos um equipamento.');
      return;
    }
    if (!colaborador.trim()) {
      showToast('Informe o colaborador do termo.');
      return;
    }
    setSaving(true);
    try {
      const responsavel = responsaveis.find((r) => r.nome === responsavelNome);
      const modelo = termoModelos.find((m) => m.nome === modeloNome);
      const termo = await criarTermo({
        equipamentoIds: selecionados.map((e) => e.id),
        colaborador,
        cargo,
        responsavelId: responsavel?.id ?? null,
        modeloId: modelo?.id ?? null,
        observacoes,
      });
      onClose();
      showToast(`${termo.numero} criado para ${selecionados.length} equipamento(s).`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} heightPercent={0.88}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Gerar termo de responsabilidade</Text>
        {equipamento && (
          <View style={styles.patBadge}>
            <Text style={styles.patText}>{equipamento.serial}</Text>
          </View>
        )}
      </View>

      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {!equipamento && (
          <View style={{ marginBottom: spacing.md }}>
            <EquipamentoPickerField
              label="Adicionar equipamento"
              value={null}
              equipamentos={equipamentos}
              onChange={handleAddEquipamento}
            />
            {selecionados.length > 0 && (
              <View style={styles.selectedList}>
                <Text style={styles.selectedTitle}>Equipamento(s) selecionado(s) ({selecionados.length}):</Text>
                {selecionados.map((eq) => (
                  <View key={eq.id} style={styles.selectedBadge}>
                    <Text style={styles.selectedBadgeText}>
                      {eq.tipo.nome} — {eq.serial} ({eq.modelo})
                    </Text>
                    <Pressable onPress={() => handleRemoveEquipamento(eq.id)} style={{ paddingLeft: 6 }}>
                      <Text style={{ color: colors.danger, fontWeight: 'bold' }}>✕</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        <FormField
          label="Colaborador"
          required
          placeholder="Nome de quem vai assinar"
          value={colaborador}
          onChangeText={setColaborador}
        />
        <FormField label="Cargo" placeholder="Ex.: Técnico de manutenção" value={cargo} onChangeText={setCargo} />
        <SelectField label="Responsável" value={responsavelNome} options={responsavelOptions} onChange={setResponsavelNome} />
        <SelectField label="Modelo do termo" value={modeloNome} options={modeloOptions} onChange={setModeloNome} />
        <FormField
          label="Observações"
          placeholder="Opcional"
          value={observacoes}
          onChangeText={setObservacoes}
          multiline
          style={{ minHeight: 70, textAlignVertical: 'top', paddingTop: 10 }}
        />
      </ScrollView>

      <View style={styles.actions}>
        <Pressable style={styles.cancelBtn} onPress={onClose}>
          <Text style={styles.cancelText}>Cancelar</Text>
        </Pressable>
        <Pressable style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={handleSave} disabled={saving}>
          <Text style={styles.saveText}>{saving ? 'Salvando…' : 'Gerar termo'}</Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  title: {
    fontFamily: fonts.titleSemiBold,
    fontSize: 19,
    color: colors.text,
  },
  patBadge: {
    borderWidth: 1,
    borderColor: 'rgba(87,178,94,0.35)',
    backgroundColor: 'rgba(87,178,94,0.12)',
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  patText: {
    fontFamily: fonts.monoSemiBold,
    fontSize: 12,
    color: colors.accent,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  cancelBtn: {
    flex: 1,
    height: touchTarget,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    color: colors.textSecondary,
  },
  saveBtn: {
    flex: 2,
    height: touchTarget,
    borderRadius: radius.sm,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    color: '#06210b',
  },
  selectedList: {
    marginTop: spacing.xs,
    gap: 6,
  },
  selectedTitle: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  selectedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  selectedBadgeText: {
    fontFamily: fonts.bodyRegular,
    fontSize: 13,
    color: colors.text,
  },
});
