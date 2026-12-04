import { IsEmail, IsString, MaxLength } from 'class-validator';

export class InscreverNaNewsletterDto {
  @IsEmail({}, { message: 'Informe um e-mail válido.' })
  @MaxLength(200)
  email!: string;
}

export class DescadastroDto {
  @IsString()
  @MaxLength(100)
  token!: string;
}
