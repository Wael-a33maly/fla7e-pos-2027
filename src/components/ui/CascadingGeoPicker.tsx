import React, { useMemo } from 'react';
import type { DeliveryHierarchyConfig, StoreDeliveryZone } from '../../types/pos';
import {
  buildDeliveryLocationTree,
  getDistrictsForGovernorate,
  getZonesForDistrict,
  getZoneVillageName,
  normalizeGeoLabel,
} from '../../utils/deliveryHelpers';

export interface CascadingGeoValue {
  governorate: string;
  district: string;
  village: string;
  deliveryZoneId: string;
}

interface CascadingGeoPickerProps {
  zones: StoreDeliveryZone[];
  hierarchy?: DeliveryHierarchyConfig;
  branchId?: string;
  activeOnly?: boolean;
  mode?: 'select' | 'filter';
  value: {
    governorate?: string;
    district?: string;
    village?: string;
    deliveryZoneId?: string;
  };
  onChange: (next: CascadingGeoValue) => void;
  showLabels?: boolean;
  compact?: boolean;
  showFeeInVillage?: boolean;
  formatPrice?: (amount: number) => string;
  className?: string;
  selectClassName?: string;
}

export const CascadingGeoPicker: React.FC<CascadingGeoPickerProps> = ({
  zones,
  hierarchy,
  branchId,
  activeOnly = false,
  mode = 'select',
  value,
  onChange,
  showLabels = true,
  compact = false,
  showFeeInVillage = false,
  formatPrice,
  className = '',
  selectClassName,
}) => {
  const tree = useMemo(
    () => buildDeliveryLocationTree(zones, hierarchy, { branchId, activeOnly }),
    [zones, hierarchy, branchId, activeOnly]
  );

  // Deduplicate governorates & districts cleanly
  const selectedGov = normalizeGeoLabel(value.governorate);
  const selectedDist = normalizeGeoLabel(value.district);
  const selectedVillage = normalizeGeoLabel(value.village);
  const selectedZoneId = normalizeGeoLabel(value.deliveryZoneId);

  const districts = useMemo(
    () => getDistrictsForGovernorate(tree, selectedGov),
    [tree, selectedGov]
  );

  const matchingZones = useMemo(
    () => getZonesForDistrict(tree, selectedGov, selectedDist),
    [tree, selectedGov, selectedDist]
  );

  // When filtering across all branches, multiple branches might share the same village name;
  // in 'select' mode with a branchId, each zone.id is unique. We allow selecting zone.id (select mode)
  // or unique village name / zone.id (filter mode).
  const villageOptions = useMemo(() => {
    if (mode === 'select') {
      return matchingZones.map((z) => ({
        key: z.id,
        zoneId: z.id,
        village: getZoneVillageName(z),
        fee: z.fee,
        estimatedMinutes: z.estimatedMinutes,
      }));
    }
    const seen = new Map<string, { key: string; zoneId: string; village: string; fee: number; estimatedMinutes: number }>();
    for (const z of matchingZones) {
      const vName = getZoneVillageName(z);
      if (!vName) continue;
      const k = vName.toLowerCase();
      if (!seen.has(k)) {
        seen.set(k, {
          key: vName,
          zoneId: z.id,
          village: vName,
          fee: z.fee,
          estimatedMinutes: z.estimatedMinutes,
        });
      }
    }
    return Array.from(seen.values());
  }, [matchingZones, mode]);

  const handleGovChange = (nextGov: string) => {
    if (!nextGov) {
      onChange({ governorate: '', district: '', village: '', deliveryZoneId: '' });
      return;
    }
    if (mode === 'filter') {
      onChange({ governorate: nextGov, district: '', village: '', deliveryZoneId: '' });
      return;
    }
    const nextDists = getDistrictsForGovernorate(tree, nextGov);
    const firstDist = nextDists[0]?.name || '';
    const nextZones = firstDist ? getZonesForDistrict(tree, nextGov, firstDist) : [];
    const firstZone = nextZones[0];
    onChange({
      governorate: nextGov,
      district: firstDist,
      village: firstZone ? getZoneVillageName(firstZone) : '',
      deliveryZoneId: firstZone?.id || '',
    });
  };

  const handleDistChange = (nextDist: string) => {
    if (!nextDist) {
      onChange({ governorate: selectedGov, district: '', village: '', deliveryZoneId: '' });
      return;
    }
    if (mode === 'filter') {
      onChange({ governorate: selectedGov, district: nextDist, village: '', deliveryZoneId: '' });
      return;
    }
    const nextZones = getZonesForDistrict(tree, selectedGov, nextDist);
    const firstZone = nextZones[0];
    onChange({
      governorate: selectedGov,
      district: nextDist,
      village: firstZone ? getZoneVillageName(firstZone) : '',
      deliveryZoneId: firstZone?.id || '',
    });
  };

  const handleVillageChange = (rawVal: string) => {
    if (!rawVal) {
      onChange({
        governorate: selectedGov,
        district: selectedDist,
        village: '',
        deliveryZoneId: '',
      });
      return;
    }
    if (mode === 'filter') {
      const matched = matchingZones.find(
        (z) => getZoneVillageName(z).toLowerCase() === rawVal.toLowerCase() || z.id === rawVal
      );
      onChange({
        governorate: selectedGov || normalizeGeoLabel(matched?.governorate),
        district: selectedDist || normalizeGeoLabel(matched?.district),
        village: matched ? getZoneVillageName(matched) : rawVal,
        deliveryZoneId: '',
      });
      return;
    }
    const matched = matchingZones.find((z) => z.id === rawVal);
    onChange({
      governorate: selectedGov || normalizeGeoLabel(matched?.governorate),
      district: selectedDist || normalizeGeoLabel(matched?.district),
      village: matched ? getZoneVillageName(matched) : '',
      deliveryZoneId: matched?.id || rawVal,
    });
  };

  const baseSelectCls =
    selectClassName ||
    `w-full ${compact ? 'h-9 text-xs px-2.5 rounded-lg' : 'h-10 text-xs sm:text-sm px-3 rounded-xl'} border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold focus:outline-none focus:border-teal-600`;

  const currentVillageValue =
    mode === 'filter'
      ? selectedVillage
      : selectedZoneId ||
        matchingZones.find((z) => getZoneVillageName(z).toLowerCase() === selectedVillage.toLowerCase())?.id ||
        '';

  return (
    <div className={`grid grid-cols-1 sm:grid-cols-3 ${compact ? 'gap-2' : 'gap-2.5'} ${className}`}>
      <div>
        {showLabels && (
          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
            المحافظة
          </label>
        )}
        <select
          value={selectedGov}
          onChange={(e) => handleGovChange(e.target.value)}
          className={baseSelectCls}
        >
          <option value="">{mode === 'filter' ? 'كل المحافظات' : '-- اختر المحافظة --'}</option>
          {tree.map((g) => (
            <option key={g.id} value={g.name}>
              {g.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        {showLabels && (
          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
            المركز / المدينة
          </label>
        )}
        <select
          value={selectedDist}
          onChange={(e) => handleDistChange(e.target.value)}
          disabled={mode === 'select' && !selectedGov && districts.length === 0}
          className={baseSelectCls}
        >
          <option value="">{mode === 'filter' ? 'كل المراكز والمدن' : '-- اختر المركز / المدينة --'}</option>
          {districts.map((d) => (
            <option key={d.id} value={d.name}>
              {d.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        {showLabels && (
          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
            القرية / المنطقة
          </label>
        )}
        <select
          value={currentVillageValue}
          onChange={(e) => handleVillageChange(e.target.value)}
          disabled={mode === 'select' && !selectedDist && villageOptions.length === 0}
          className={baseSelectCls}
        >
          <option value="">{mode === 'filter' ? 'كل القرى والمناطق' : '-- اختر القرية / المنطقة --'}</option>
          {villageOptions.map((opt) => (
            <option key={opt.key} value={opt.key}>
              {showFeeInVillage && formatPrice
                ? `${opt.village} — ${formatPrice(opt.fee)} (~${opt.estimatedMinutes} د)`
                : opt.village}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};
