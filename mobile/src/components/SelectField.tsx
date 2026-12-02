import React, { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { FormField } from './FormField';
import { Feather } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { fonts } from '../theme/typography';
import { radius, spacing, touchTarget } from '../theme/spacing';

interface SelectFieldProps {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  required?: boolean;
  searchable?: boolean;
}

export function SelectField({ label, value, options, onChange, required, searchable }: SelectFieldProps) {
  const [open, setOpen] = useState(false);

  const [search, setSearch] = useState('');
  const normalize = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const results = searchable ? options.filter((item) => normalize(item).includes(normalize(search.trim()))) : options;

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>
        {label}
        {required ? ' *' : ''}
      </Text>
      <Pressable style={styles.field} onPress={() => { setSearch(''); setOpen(true); }}>
        <Text style={styles.value}>{value || (searchable ? 'Buscar...' : 'Selecione')}</Text>
        <Feather name="chevron-down" size={16} color={colors.textMuted} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <View style={styles.optionsCard}>
            <Text style={styles.optionsTitle}>{label}</Text>
            {searchable && (
              <FormField label="Buscar" accessibilityLabel={`Buscar ${label}`} placeholder="Digite para buscar" value={search} onChangeText={setSearch} />
            )}
            <FlatList
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={<Text style={styles.optionText}>Nenhum resultado</Text>}
              data={results}
              keyExtractor={(item) => item}
              style={{ maxHeight: 340 }}
              renderItem={({ item }) => (
                <Pressable
                  style={styles.option}
                  onPress={() => {
                    onChange(item);
                    setOpen(false);
                  }}
                >
                  <Text style={[styles.optionText, item === value && { color: colors.accent }]}>{item}</Text>
                  {item === value && <Feather name="check" size={16} color={colors.accent} />}
                </Pressable>
              )}
            />
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginBottom: spacing.md,
  },
  label: {
    fontFamily: fonts.bodyMedium,
    fontSize: 12.5,
    color: colors.textSecondary,
    marginBottom: 6,
  },
  field: {
    minHeight: touchTarget,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceFrom,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  value: {
    fontFamily: fonts.bodyRegular,
    fontSize: 14.5,
    color: colors.text,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 6, 8, 0.65)',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  optionsCard: {
    backgroundColor: colors.surfaceFrom,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  optionsTitle: {
    fontFamily: fonts.titleSemiBold,
    fontSize: 14,
    color: colors.text,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.sm,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
  },
  optionText: {
    fontFamily: fonts.bodyRegular,
    fontSize: 14,
    color: colors.text,
  },
});
