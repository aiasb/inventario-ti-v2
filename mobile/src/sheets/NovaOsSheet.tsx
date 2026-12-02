import React, { useEffect, useState } from 'react';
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
import { Equipamento, TipoManutencao } from '../types/models';

const TIPOS: TipoManutencao[] = ['Corretiva', 'Preventiva'];

export function NovaOsSheet({
  visible,
  onClose,
  equipamento,
}: {
  visible: boolean;
  onClose: () => void;
  /** Quando omitido, o usuário escolhe o equipamento na própria sheet. */
  equipamento?: Equipamento | null;
}) {
  const { equipamentos, abrirOs } = useAppData();
  const { showToast } = useToast();
  const [selecionado, setSelecionado] = useState<Equipamento | null>(equipamento ?? null);
  const [titulo, setTitulo] = useState('');
  const [tipo, setTipo] = useState<TipoManutencao>('Corretiva');
  const [tecnico, setTecnico] = useState('');
  const [custo, setCusto] = useState('');
  const [descricao, setDescricao] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) setSelecionado(equipamento ?? null);
  }, [visible, equipamento]);

  function reset() {
    setTitulo('');
    setTipo('Corretiva');
    setTecnico('');
    setCusto('');
    setDescricao('');
  }

  async function handleSave() {
    if (!selecionado) {
      showToast('Selecione um equipamento.');
      return;
    }
    if (!titulo.trim()) {
      showToast('Informe um título para a OS.');
      return;
    }
    setSaving(true);
    try {
      const parsedCusto = custo ? parseFloat(custo.replace(',', '.')) : undefined;
      const os = await abrirOs({
        equipamentoId: selecionado.id,
        titulo,
        tipo,
        tecnico,
        custo: isNaN(parsedCusto!) ? undefined : parsedCusto,
        descricao,
      });
      reset();
      onClose();
      showToast(`${os.os} aberta para ${selecionado.serial}.`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} heightPercent={0.82}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Abrir OS</Text>
        {equipamento && (
          <View style={styles.patBadge}>
            <Text style={styles.patText}>{equipamento.serial}</Text>
          </View>
        )}
      </View>

      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {!equipamento && (
          <EquipamentoPickerField
            label="Equipamento"
            required
            value={selecionado}
            equipamentos={equipamentos}
            onChange={setSelecionado}
          />
        )}

        <FormField label="Título" required placeholder="Ex.: Tela com defeito" value={titulo} onChangeText={setTitulo} />
        <SelectField label="Tipo" value={tipo} options={TIPOS} onChange={(v) => setTipo(v as TipoManutencao)} />
        <FormField label="Técnico responsável" placeholder="Nome do técnico" value={tecnico} onChangeText={setTecnico} />
        <FormField label="Custo estimado (R$)" placeholder="0.00" keyboardType="numeric" value={custo} onChangeText={setCusto} />
        <FormField
          label="Descrição detalhada"
          placeholder="Descreva o problema ou serviço a ser realizado…"
          value={descricao}
          onChangeText={setDescricao}
          multiline
          style={{ minHeight: 70, textAlignVertical: 'top', paddingTop: 10 }}
        />
      </ScrollView>

      <View style={styles.actions}>
        <Pressable style={styles.cancelBtn} onPress={onClose}>
          <Text style={styles.cancelText}>Cancelar</Text>
        </Pressable>
        <Pressable style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={handleSave} disabled={saving}>
          <Text style={styles.saveText}>{saving ? 'Salvando…' : 'Abrir OS'}</Text>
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
    fontFamily: fonts.bodySemiBold,
    fontSize: 14,
    color: '#06210b',
  },
});
