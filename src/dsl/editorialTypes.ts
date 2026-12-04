/**
 * Responsabilidad Única: Definir los contratos tipados del DSL para los bloques visuales
 * editoriales de documental (`stat-callout`, `versus-split`, `checklist-card`, `editorial-chart`)
 * y la configuración de Micro Ken Burns en fotografías.
 */

export type EditorialBlockVariant =
  | 'stat-callout'
  | 'versus-split'
  | 'checklist-card'
  | 'editorial-chart';

export interface DslKenBurnsConfig {
  /** Activa o desactiva el zoom/paneo interno sutil en la fotografía (activo por defecto) */
  enabled?: boolean;
  /** Escala inicial interna (ej. 1.0) */
  zoomFrom?: number;
  /** Escala final interna (ej. 1.06) */
  zoomTo?: number;
  /** Desplazamiento horizontal normalizado (-1 a +1) dentro del excedente de recorte */
  panX?: number;
  /** Desplazamiento vertical normalizado (-1 a +1) dentro del excedente de recorte */
  panY?: number;
}

export interface DslStatCalloutConfig {
  variant: 'stat-callout';
  /** Valor numérico objetivo del contador animado (ej. 70) */
  value: number;
  /** Valor inicial desde el cual cuenta (por defecto 0) */
  fromValue?: number;
  /** Prefijo opcional antes del número (ej. "+", "~", "$") */
  prefix?: string;
  /** Sufijo opcional después del número (ej. "%", " min", "×") */
  suffix?: string;
  /** Cantidad de decimales a mostrar (por defecto 0) */
  decimals?: number;
  /** Titular principal corto debajo del dato gigante */
  headline: string;
  /** Bajada o contexto breve opcional */
  caption?: string;
  /** Etiqueta superior tipo ficha de archivo (ej. "DATO CLAVE") */
  kicker?: string;
  /** Color de acento para el número y subrayado a mano */
  accentColor?: string;
  /** Fotografía real opcional embebida al costado del dato */
  src?: string;
  /** Consulta descriptiva de la foto opcional */
  imageQuery?: string;
  /** Epígrafe opcional de la foto */
  imageLabel?: string;
}

export type VersusVerdict = 'good' | 'bad' | 'neutral';

export interface DslVersusSide {
  /** Título corto del lado A o B */
  title: string;
  /** Bajada breve opcional */
  subtitle?: string;
  /** URL directa verificada de la fotografía real de este lado */
  src?: string;
  /** Consulta descriptiva de la foto */
  imageQuery?: string;
  /** Sello de veredicto ('good' verde ✓, 'bad' terracota ✕, 'neutral' sepia) */
  verdict?: VersusVerdict;
  /** Texto corto de la píldora de sello (ej. "Frena defensas" / "Blinda tu mañana") */
  badge?: string;
}

export interface DslVersusSplitConfig {
  variant: 'versus-split';
  /** Encabezado superior opcional de la lámina comparativa */
  kicker?: string;
  /** Etiqueta del sello central (por defecto "VS") */
  vsLabel?: string;
  left: DslVersusSide;
  right: DslVersusSide;
}

export interface DslChecklistItem {
  /** Texto principal del ítem (breve y escaneable) */
  text: string;
  /** Detalle corto opcional debajo o al lado */
  detail?: string;
  /** Si es false, aparece como ítem pendiente/advertencia; por defecto true (tilde verde) */
  checked?: boolean;
  /** Retraso manual en segundos desde el inicio de la toma (si se omite, se reparte proporcionalmente) */
  delay?: number;
}

export interface DslChecklistCardConfig {
  variant: 'checklist-card';
  /** Etiqueta superior opcional (ej. "GUÍA PRÁCTICA") */
  kicker?: string;
  /** Título interno de la hoja de apuntes */
  title?: string;
  /** Subtítulo opcional */
  subtitle?: string;
  /** Lista de 2 a 6 ítems que se van revelando y tildando a mano */
  items: DslChecklistItem[];
  /** Color de acento de los tildes */
  accentColor?: string;
}

export interface DslEditorialChartSeries {
  /** Nombre en la leyenda (ej. "Desayuno azucarado", "Proteína + fibra") */
  label: string;
  /** Color de tinta de la curva o barra */
  color?: string;
  /** Valores normalizados o reales (2 a 12 puntos) */
  points: number[];
  /** Si es true, traza la curva con línea punteada a lápiz */
  dashed?: boolean;
  /** Etiqueta corta que aparece en el pico o punto final (ej. "Pico rápido", "Estable") */
  callout?: string;
}

export interface DslEditorialChartConfig {
  variant: 'editorial-chart';
  /** Etiqueta superior tipo ficha técnica */
  kicker?: string;
  /** Título del gráfico */
  title?: string;
  /** Modo visual: 'curve' (curva suave a tinta, por defecto) o 'bars' (barras editoriales) */
  mode?: 'curve' | 'bars';
  /** Etiqueta del eje X (ej. "Horas tras el desayuno") */
  xLabel?: string;
  /** Etiqueta del eje Y (ej. "Glucosa / Energía") */
  yLabel?: string;
  /** Marcas cortas del eje X (ej. ["0h", "1h", "2h", "3h", "4h"]) */
  xTicks?: string[];
  /** Series a graficar (1 a 3 series en curva; 1 serie en barras) */
  series: DslEditorialChartSeries[];
}

export type DslEditorialBlockConfig =
  | DslStatCalloutConfig
  | DslVersusSplitConfig
  | DslChecklistCardConfig
  | DslEditorialChartConfig;
