import { Controller, Get, Query } from '@nestjs/common';
import { okResponse } from '../common/api-response';
import {
  parseCatalogQueryParams,
  SearchService,
  type RawCatalogQueryParams,
} from './search.service';

@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get('suggest')
  async suggest(@Query('q') q = '') {
    return okResponse(await this.search.suggest(q));
  }

  @Get()
  async searchCatalog(@Query() query: RawCatalogQueryParams) {
    const result = await this.search.searchProducts(parseCatalogQueryParams(query));
    return okResponse({ items: result.items, facets: result.facets }, result.meta);
  }
}
