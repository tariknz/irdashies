import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  getTailwindStyle,
  getColor,
  colorNumToHex,
  setLeagueSingleClassColor,
} from './colors';

describe('colors', () => {
  describe('getTailwindColor', () => {
    it('should return the default colors for an unknown color', () => {
      vi.stubGlobal('getComputedStyle', () => ({
        getPropertyValue: () => '#123456',
      }));

      expect(getTailwindStyle(0x123456)).toEqual({
        driverIcon: 'bg-sky-800 border-sky-500',
        classHeader: 'bg-sky-500 border-sky-500',
        fill: 'fill-sky-500',
        canvasFill: '#123456',
        borderColor: 'border-sky-500',
      });

      vi.unstubAllGlobals();
    });
  });

  describe('getTailwindStyle in multiclass', () => {
    beforeEach(() => {
      vi.stubGlobal('getComputedStyle', () => ({
        getPropertyValue: () => '#123456',
      }));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('reads only the requested theme colour and observes later theme changes', () => {
      let themeColour = '#123456';
      const getPropertyValue = vi.fn(() => themeColour);
      const computedStyle = vi.fn(() => ({ getPropertyValue }));
      vi.stubGlobal('getComputedStyle', computedStyle);

      expect(getTailwindStyle(undefined, 0x33ceff).canvasFill).toBe('#123456');
      expect(computedStyle).toHaveBeenCalledTimes(1);
      expect(getPropertyValue).toHaveBeenCalledExactlyOnceWith(
        '--color-blue-500'
      );

      themeColour = '#abcdef';
      expect(getTailwindStyle(undefined, 0x33ceff).canvasFill).toBe('#abcdef');
      expect(computedStyle).toHaveBeenCalledTimes(1);
    });

    it('does not read theme styles for an exact LMU colour', () => {
      const computedStyle = vi.fn();
      vi.stubGlobal('getComputedStyle', computedStyle);
      expect(getTailwindStyle(0xff000a, undefined, true).canvasFill).toBe(
        '#ff000a'
      );
      expect(computedStyle).not.toHaveBeenCalled();
    });

    it('replaces the live declaration when the document root changes', () => {
      const firstRoot = document.createElement('html');
      const secondRoot = document.createElement('html');
      const computedStyle = vi.fn((root: Element) => ({
        getPropertyValue: () => (root === firstRoot ? '#123456' : '#abcdef'),
      }));
      vi.stubGlobal('getComputedStyle', computedStyle);
      const rootGetter = vi.spyOn(document, 'documentElement', 'get');
      try {
        rootGetter.mockReturnValue(firstRoot);
        expect(getColor('blue')).toBe('#123456');
        expect(getColor('red')).toBe('#123456');
        expect(computedStyle).toHaveBeenCalledTimes(1);
        rootGetter.mockReturnValue(secondRoot);
        expect(getColor('blue')).toBe('#abcdef');
        expect(computedStyle).toHaveBeenCalledTimes(2);
      } finally {
        rootGetter.mockRestore();
      }
    });

    // The class colour lookup only runs in multiclass mode. Single class
    // sessions fall through to the highlight colour instead, which is why a
    // class split that leaves the sim reporting one class renders untinted.
    it('gives each iracing class colour a distinct style', () => {
      const styles = [16767577, 3395327, 16734344, 11430911, 5504887, 13849600]
        .map((color) => getTailwindStyle(color, undefined, true))
        .map((style) => style.classHeader);

      expect(new Set(styles).size).toBe(styles.length);
    });

    it('draws a color outside the class palettes in that color', () => {
      const computedStyle = vi.fn();
      vi.stubGlobal('getComputedStyle', computedStyle);
      document.getElementById('irdashies-class-colors')?.remove();

      const style = getTailwindStyle(0x00ff00, undefined, true);

      expect(style).toEqual({
        driverIcon: 'class-color-00ff00-icon',
        classHeader: 'class-color-00ff00-header',
        fill: 'class-color-00ff00-fill',
        canvasFill: '#00ff00',
        borderColor: 'class-color-00ff00-border',
      });
      expect(computedStyle).not.toHaveBeenCalled();
      vi.unstubAllGlobals();

      const header = document.createElement('div');
      header.className = style.classHeader;
      document.body.appendChild(header);
      try {
        expect(window.getComputedStyle(header).backgroundColor).toBe(
          'rgb(0, 255, 0)'
        );
      } finally {
        header.remove();
      }
    });

    it('keeps white, the sim value for no class color, grey', () => {
      expect(getTailwindStyle(0xffffff, undefined, true).classHeader).toBe(
        'bg-stone-500 border-stone-500'
      );
    });

    it('keeps the sim no-color values grey and draws near-white exactly', () => {
      expect(getTailwindStyle(0xffffff, undefined, true).classHeader).toBe(
        'bg-stone-500 border-stone-500'
      );
      expect(getTailwindStyle(0, undefined, true).classHeader).toBe(
        'bg-stone-500 border-stone-500'
      );
      expect(getTailwindStyle(0xfffffe, undefined, true)).toMatchObject({
        classHeader: 'class-color-fffffe-header',
        canvasFill: '#fffffe',
      });
    });

    it('gives a custom color an opaque, darker class info like the sim classes', () => {
      document.getElementById('irdashies-class-colors')?.remove();
      getTailwindStyle(0xdc2626, undefined, true);

      const rules =
        document.getElementById('irdashies-class-colors')?.textContent ?? '';
      expect(rules).toContain(
        '.class-color-dc2626-icon{background-color:oklch(from #dc2626 min(calc(l * 0.65), 0.476) calc(c * 0.65) h);border-color:#dc2626}'
      );
      expect(rules).not.toContain('#dc26264d');
    });

    it('adds the rules for a custom color once per document', () => {
      document.getElementById('irdashies-class-colors')?.remove();
      getTailwindStyle(0x123abc, undefined, true);
      getTailwindStyle(0x123abc, undefined, true);
      getTailwindStyle(0xabc123, undefined, true);

      const sheet = document.getElementById('irdashies-class-colors');
      expect(sheet?.childNodes).toHaveLength(2);

      sheet?.remove();
      getTailwindStyle(0x123abc, undefined, true);
      expect(
        document.getElementById('irdashies-class-colors')?.textContent
      ).toContain('.class-color-123abc-header');
    });

    it('draws every single-class color in the lone league class color', () => {
      setLeagueSingleClassColor(0xdc2626);
      try {
        expect(getTailwindStyle(0xdc2626, 0x33ceff, false)).toMatchObject({
          classHeader: 'class-color-dc2626-header',
          canvasFill: '#dc2626',
        });
        expect(getTailwindStyle(0x33ceff, 0x33ceff, false).classHeader).toBe(
          'class-color-dc2626-header'
        );
        expect(getTailwindStyle(undefined, undefined, false).classHeader).toBe(
          'class-color-dc2626-header'
        );
        expect(getTailwindStyle(16734344, 0x33ceff, true).classHeader).not.toBe(
          'class-color-dc2626-header'
        );
      } finally {
        setLeagueSingleClassColor(undefined);
      }
      expect(getTailwindStyle(0xdc2626, 0x33ceff, false).classHeader).toBe(
        'bg-blue-500 border-blue-500'
      );
    });

    it('uses the highlight colour outside multiclass', () => {
      const highlighted = getTailwindStyle(undefined, 0xffda59, false);

      expect(highlighted.classHeader).toBe('bg-yellow-500 border-yellow-500');
    });

    it('ignores the highlight colour in multiclass', () => {
      // Class identity wins over the player highlight, otherwise every row
      // would take the player's colour in a multiclass field.
      const style = getTailwindStyle(16734344, 0xffda59, true);

      expect(style.classHeader).not.toBe('bg-yellow-500 border-yellow-500');
    });
  });

  describe('colorNumToHex', () => {
    it('returns undefined for no colour', () => {
      expect(colorNumToHex(undefined)).toBeUndefined();
      expect(colorNumToHex(null as unknown as number)).toBeUndefined();
    });

    it('formats a colour as six hex digits', () => {
      expect(colorNumToHex(0xff5888)).toBe('#ff5888');
    });

    it('pads short values rather than emitting a short hex', () => {
      // #00000f, not #f — a truncated value is not a valid CSS colour.
      expect(colorNumToHex(0x0f)).toBe('#00000f');
    });

    it('drops anything above the low 24 bits', () => {
      // iRacing packs flags into the high byte of some colour fields.
      expect(colorNumToHex(0xff123456)).toBe('#123456');
    });

    it('handles black', () => {
      expect(colorNumToHex(0)).toBe('#000000');
    });
  });
});
