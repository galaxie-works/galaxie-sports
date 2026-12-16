'use client';

import type { MedalTable as MedalTableData } from '@galaxie/contracts';
import { type ColumnDef, useTable } from '@tanstack/react-table';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';

import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
  type DataGridFeatures,
} from '@/components/reui/data-grid/data-grid';
import { DataGridPagination } from '@/components/reui/data-grid/data-grid-pagination';
import { DataGridTable } from '@/components/reui/data-grid/data-grid-table';
import { CountryFlag } from '@/components/sport/country-flag';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useI18n } from '@/lib/i18n/client';
import type { Dictionary } from '@/lib/i18n/dictionary';
import { fill } from '@/lib/i18n/text';

import { medalRows, type MedalSort } from './medal-rows';

type Row = MedalTableData['data'][number];

/**
 * Quadro de medalhas da edição (#70): ordem por ouros ou pelo total, só a América Latina ou todos, e a busca por país.
 * A API devolve o quadro inteiro com as duas posições (`rank_by_gold`, `rank_by_total`): ordenar e filtrar aqui não
 * chama a API de novo, e a posição mostrada é sempre a do quadro inteiro. Os países da América Latina vêm do servidor
 * (o recorte `region=latam` da própria API), para a lista não ter uma segunda fonte.
 */
export function MedalTable({
  rows,
  latamCodes,
  labels: m,
}: {
  rows: Row[];
  latamCodes: string[];
  /** Textos do quadro (`multisport.medals`), vindos do servidor: o namespace não vai inteiro ao navegador. */
  labels: Dictionary['multisport']['medals'];
}) {
  const { locale, t } = useI18n();
  const grid = t.admin.table.grid;
  const [sort, setSort] = useState<MedalSort>('gold');
  const [region, setRegion] = useState<'all' | 'latam'>('all');
  const [query, setQuery] = useState('');

  const latam = useMemo(() => new Set(latamCodes), [latamCodes]);
  const data = useMemo(
    () => medalRows(rows, { sort, region, latam, query, locale }),
    [rows, sort, region, latam, query, locale],
  );

  const columns = useMemo<ColumnDef<DataGridFeatures, Row>[]>(
    () => [
      {
        id: 'rank',
        header: m.rank,
        cell: ({ row }) => (
          <span className="tabular-nums">
            {sort === 'gold' ? row.original.rank_by_gold : row.original.rank_by_total}
          </span>
        ),
        size: 64,
      },
      {
        id: 'country',
        header: m.country,
        cell: ({ row }) => (
          <span className="flex min-w-0 items-center gap-2">
            {row.original.noc.iso2 ? (
              <CountryFlag code={row.original.noc.iso2} />
            ) : (
              <span className="bg-muted text-muted-foreground rounded-[2px] px-1 text-xs font-medium">
                {row.original.noc.code}
              </span>
            )}
            <span className="truncate font-medium">{row.original.noc.name}</span>
            <span className="text-muted-foreground text-xs">{row.original.noc.code}</span>
          </span>
        ),
        size: 280,
      },
      ...(['gold', 'silver', 'bronze', 'total'] as const).map((k): ColumnDef<DataGridFeatures, Row> => ({
        id: k,
        header: m[k],
        cell: ({ row }) => (
          <span className={k === 'total' ? 'font-semibold tabular-nums' : 'tabular-nums'}>
            {row.original[k]}
          </span>
        ),
        size: 80,
      })),
    ],
    [m, sort],
  );

  const table = useTable({
    features: dataGridFeatures,
    data,
    columns,
    getRowId: (r) => r.noc.code,
    initialState: { pagination: { pageIndex: 0, pageSize: 25 } },
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          value={[sort]}
          onValueChange={(v: string[]) => v[0] && setSort(v[0] as MedalSort)}
          variant="outline"
          size="sm"
          aria-label={m.sortLabel}
        >
          <ToggleGroupItem value="gold">{m.byGold}</ToggleGroupItem>
          <ToggleGroupItem value="total">{m.byTotal}</ToggleGroupItem>
        </ToggleGroup>
        <ToggleGroup
          value={[region]}
          onValueChange={(v: string[]) => v[0] && setRegion(v[0] as 'all' | 'latam')}
          variant="outline"
          size="sm"
          aria-label={m.regionLabel}
        >
          <ToggleGroupItem value="all">{m.allCountries}</ToggleGroupItem>
          <ToggleGroupItem value="latam">{m.latam}</ToggleGroupItem>
        </ToggleGroup>
        <InputGroup className="w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            placeholder={m.search}
            aria-label={m.searchLabel}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </InputGroup>
      </div>
      <DataGrid
        table={table}
        recordCount={data.length}
        emptyMessage={m.empty}
        tableLayout={{ headerBackground: true }}
        i18n={{
          labels: {
            rowsPerPage: grid.rowsPerPage,
            paginationInfo: ({ from, to, count }) => fill(grid.paginationInfo, { from, to, count }),
            sortAscending: grid.sortAscending,
            sortDescending: grid.sortDescending,
            previousPage: grid.previousPage,
            nextPage: grid.nextPage,
            goToPage: (page) => fill(grid.goToPage, { page }),
            loading: grid.loading,
            empty: m.empty,
          },
        }}
      >
        <DataGridContainer>
          <DataGridTable />
        </DataGridContainer>
        {data.length > 25 ? (
          <div className="px-4 py-3">
            <DataGridPagination sizes={[25, 50, 100]} />
          </div>
        ) : null}
      </DataGrid>
    </div>
  );
}
