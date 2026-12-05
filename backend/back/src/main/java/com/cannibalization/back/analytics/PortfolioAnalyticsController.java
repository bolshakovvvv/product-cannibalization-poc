package com.cannibalization.back.analytics;

import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/analytics/portfolio")
public class PortfolioAnalyticsController {

    private final PortfolioAnalyticsService service;

    public PortfolioAnalyticsController(PortfolioAnalyticsService service) {
        this.service = service;
    }

    @GetMapping("/products")
    public List<PortfolioAnalyticsService.ProductOption> products() {
        return service.products();
    }

    @GetMapping("/audiences")
    public List<PortfolioAnalyticsService.AudienceInfo> audiences() {
        return service.audiences();
    }

    @GetMapping("/dashboard")
    public PortfolioAnalyticsService.Dashboard dashboard(
            @RequestParam UUID audienceId,
            @RequestParam(defaultValue = "DMS") String source,
            @RequestParam(defaultValue = "ALL") String assignment,
            @RequestParam(defaultValue = "SEGMENT") String dimension,
            @RequestParam(required = false) String segment,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to
    ) {
        var filter = new PortfolioAnalyticsService.Filter(
                audienceId,
                PortfolioAnalyticsService.Product.parse(source),
                PortfolioAnalyticsService.Assignment.parse(assignment),
                from, to, segment);
        return service.dashboard(filter, PortfolioAnalyticsService.Dimension.parse(dimension));
    }

    @GetMapping("/clients/{clientId}/episode")
    public PortfolioAnalyticsService.Episode episode(@PathVariable String clientId,
                                                      @RequestParam UUID audienceId) {
        var result = service.episode(audienceId, clientId);
        if (result == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Клиент не найден");
        }
        return result;
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public Map<String, String> invalidRequest(IllegalArgumentException ex) {
        return Map.of("error", ex.getMessage());
    }
}
