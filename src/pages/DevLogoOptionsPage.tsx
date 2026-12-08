import { LOGO_OPTIONS, LockupOptionSvg, MarkOptionSvg } from '../components/brand/LogoOptions';

const COMPARISON_SIZES = [16, 32, 64, 256] as const;
const QUALITY_BAR_SIZES = [16, 32, 48, 180, 512] as const;

const PANELS = [
  {
    id: 'light',
    label: 'Light Theme (#F6F3EE / #1F1B16 / #C8741A)',
    bg: '#F6F3EE',
    surface: '#FBF9F6',
    tabBg: '#E7E4DF',
    tabActiveBg: '#FFFFFF',
    border: '#E4DED5',
    ink: '#1F1B16',
    muted: '#7A7167',
    accent: '#C8741A',
  },
  {
    id: 'dark',
    label: 'Dark Theme (#14110F / #EDE7DF / #E0913A)',
    bg: '#14110F',
    surface: '#1B1714',
    tabBg: '#202124',
    tabActiveBg: '#323639',
    border: '#2A2521',
    ink: '#EDE7DF',
    muted: '#8F857A',
    accent: '#E0913A',
  },
] as const;

export default function DevLogoOptionsPage() {
  return (
    <div className="min-h-screen bg-[#F6F3EE] text-[#1F1B16] p-6 space-y-10">
      <div className="border-b border-[#E4DED5] pb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-[16px] font-semibold tracking-[-0.01em]">
            Reese&rsquo;s — Dev Logo Options Review
          </h1>
          <p className="text-[12px] text-[#7A7167]">
            32×32 grid · 3 shapes max · 16, 32, 64, 256 px comparison + Chosen Option 1 QC sheet
          </p>
        </div>
        <span className="font-mono-tabular text-[11.5px] text-[#7A7167]">
          DEV ONLY (/dev/logo-options)
        </span>
      </div>

      {/* Selected Option 1 QC Sheet: 16, 32, 48, 180, 512 + Browser Tabs */}
      <section className="space-y-4 border border-[#E4DED5] bg-[#FBF9F6] p-4 rounded-[4px]">
        <div>
          <h2 className="text-[14px] font-semibold text-[#1F1B16]">
            Chosen Mark — Option 1 (Aperture R): 16, 32, 48, 180, 512 px &amp; Browser Tabs
          </h2>
          <p className="text-[12px] text-[#7A7167]">
            Evaluates favicon/app-icon legibility and contrast across both light and dark themes.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {PANELS.map((panel) => (
            <div
              key={panel.id}
              className="rounded-[4px] border p-4 space-y-4"
              style={{ backgroundColor: panel.bg, borderColor: panel.border, color: panel.ink }}
            >
              <div className="font-mono-tabular text-[11px]" style={{ color: panel.muted }}>
                {panel.label}
              </div>

              {/* Simulated Browser Tab Strip */}
              <div
                className="rounded-[4px] px-2 pt-2 flex items-end gap-1.5"
                style={{ backgroundColor: panel.tabBg }}
              >
                <div
                  className="rounded-t-[6px] px-3 py-1.5 flex items-center gap-2 text-[12px] max-w-[220px]"
                  style={{
                    backgroundColor: panel.tabActiveBg,
                    color: panel.id === 'light' ? '#1F1B16' : '#EDE7DF',
                  }}
                >
                  <MarkOptionSvg optionId="aperture-r" size={16} accentColor={panel.accent} />
                  <span className="truncate font-medium">Raw Posts · Reese&rsquo;s</span>
                </div>
                <div
                  className="px-3 py-1.5 flex items-center gap-2 text-[12px] opacity-75"
                  style={{ color: panel.id === 'light' ? '#1F1B16' : '#EDE7DF' }}
                >
                  <MarkOptionSvg optionId="aperture-r" size={16} accentColor={panel.accent} />
                  <span className="truncate">Settings · Reese&rsquo;s</span>
                </div>
              </div>

              {/* 16, 32, 48, 180, 512 px */}
              <div className="flex flex-wrap items-end gap-4">
                {QUALITY_BAR_SIZES.map((sz) => (
                  <div key={sz} className="flex flex-col items-start gap-1">
                    <div
                      className="flex items-center justify-center border"
                      style={{
                        borderColor: panel.border,
                        backgroundColor: panel.surface,
                        padding: sz >= 180 ? 12 : 4,
                      }}
                    >
                      <MarkOptionSvg optionId="aperture-r" size={sz} accentColor={panel.accent} />
                    </div>
                    <span
                      className="font-mono-tabular text-[10.5px]"
                      style={{ color: panel.muted }}
                    >
                      {sz}px
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Side-by-side comparison of 3 options */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {LOGO_OPTIONS.map((opt) => (
          <section
            key={opt.id}
            className="border border-[#E4DED5] bg-[#FBF9F6] p-4 space-y-4 rounded-[4px]"
          >
            <div>
              <h2 className="text-[14px] font-semibold text-[#1F1B16]">{opt.name}</h2>
              <p className="text-[12px] text-[#7A7167]">{opt.subtitle}</p>
            </div>

            {PANELS.map((panel) => (
              <div
                key={panel.id}
                className="rounded-[4px] border p-4 space-y-4"
                style={{
                  backgroundColor: panel.bg,
                  borderColor: panel.border,
                  color: panel.ink,
                }}
              >
                <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                  <span style={{ color: panel.muted }}>{panel.label}</span>
                </div>

                <div
                  className="p-3 rounded-[4px] border flex items-center justify-between gap-3"
                  style={{ backgroundColor: panel.surface, borderColor: panel.border }}
                >
                  <LockupOptionSvg optionId={opt.id} height={24} accentColor={panel.accent} />
                  <MarkOptionSvg optionId={opt.id} size={24} mono />
                </div>

                <div className="flex flex-wrap items-end gap-4">
                  {COMPARISON_SIZES.map((sz) => (
                    <div key={sz} className="flex flex-col items-start gap-1">
                      <div
                        className="flex items-center justify-center border"
                        style={{
                          borderColor: panel.border,
                          backgroundColor: panel.surface,
                          padding: sz >= 64 ? 8 : 4,
                        }}
                      >
                        <MarkOptionSvg optionId={opt.id} size={sz} accentColor={panel.accent} />
                      </div>
                      <span
                        className="font-mono-tabular text-[10.5px]"
                        style={{ color: panel.muted }}
                      >
                        {sz}px
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
