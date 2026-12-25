import { Link } from 'react-router-dom';
import { BrandMark } from '../../components/BrandMark';

/** The mark and the name, as a link home. `invert` is the form for a dark background. */
export function Logo({ invert = false }: { invert?: boolean }) {
  return (
    <Link to="/" className="m-tap flex items-center gap-2">
      <BrandMark size={32} invert={invert} className="rounded-lg" />
      <span
        className="font-extrabold tracking-tight text-[17px]"
        style={{ fontFamily: "'Manrope', Inter, sans-serif", color: invert ? '#F8FAFC' : '#0F172A' }}
      >
        Fynora
      </span>
    </Link>
  );
}
