import rajeshImg from '../assets/images/officer_rajesh_patil_1794583139502.jpg';
import priyaImg from '../assets/images/officer_sneha_deshmukh_1794583139859.jpg';
import raviImg from '../assets/images/officer_vikram_shinde_1794583139389.jpg';

export const OFFICER_AVATARS: Record<string, string> = {
  'off-rajesh': rajeshImg,
  'off-priya': priyaImg,
  'off-ravi': raviImg,
};

export function getOfficerAvatar(officerId: string): string | undefined {
  return OFFICER_AVATARS[officerId];
}
