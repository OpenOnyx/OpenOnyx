import { expect, it } from 'vitest';
import { quotePage, pageFromLink, positionKey, relativeBox } from '../src/components/documents/pdfStudyState';

it('quotes all lines with the page and a safe vault-relative reference', () => {
  const quote = quotePage('One/Growth #2.pdf', 7, 'First\r\nSecond');
  expect(quote).toBe('> First\n> Second\n>\n> [[One/Growth%20%232.pdf#page=7|Growth  2.pdf · p. 7]]');
  expect(pageFromLink('page=7')).toBe(7);
  for (const heading of ['page=0','-2','page=1.1','Appendix']) expect(pageFromLink(heading)).toBeNull();
  expect(positionKey('One','same.pdf')).not.toBe(positionKey('Two','same.pdf'));
});
it('clips highlights to the page and stores proportions for resizing', () => {
  const page = { left: 50, top: 10, right: 250, bottom: 510, width: 200, height: 500 } as DOMRect;
  const box = { left: 0, right: 150, top: 60, bottom: 80 } as DOMRect;
  expect(relativeBox(box, page)).toEqual({x:0,y:.1,w:.5,h:.04});
  expect(relativeBox({...box, right: 10} as DOMRect, page)).toBeNull();
});
